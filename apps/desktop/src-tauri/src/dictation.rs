//! Speech in place of typing. macOS turns it into text, on this Mac when it knows the language.

use serde::Serialize;
use tauri::{AppHandle, WebviewWindow};
use uuid::Uuid;

pub const SUPPORTED: bool = cfg!(target_os = "macos");

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub enum Heard {
    /// How loud the last moment was, from 0 to 1.
    Level { value: f32 },
    /// Everything said so far.
    Text { text: String },
    /// The microphone is off and this text will not change.
    Done { text: String, error: Option<String> },
}

/// After a pause macOS starts its text from the beginning, so finished parts are kept here.
#[cfg(any(target_os = "macos", test))]
#[derive(Default)]
struct Spoken {
    finished: String,
    current: String,
}

#[cfg(any(target_os = "macos", test))]
impl Spoken {
    fn hear(&mut self, text: &str, complete: bool) {
        let text = text.trim();
        // The last result is empty when nothing was said after a pause.
        if !text.is_empty() {
            self.current = text.into();
        }
        if complete {
            self.close();
        }
    }

    fn close(&mut self) {
        self.finished = self.text();
        self.current.clear();
    }

    fn text(&self) -> String {
        let parts = [self.finished.as_str(), self.current.as_str()];
        parts.map(str::trim).join(" ").trim().into()
    }
}

/// Listens until `stop_dictation`. The page gets `asc:dictation` events with the same id.
#[tauri::command]
#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
pub async fn start_dictation(
    window: WebviewWindow,
    id: Uuid,
    language: Option<String>,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use tauri::{Emitter, Manager};

        #[derive(Clone, Serialize)]
        struct Event {
            id: Uuid,
            #[serde(flatten)]
            heard: Heard,
        }

        native::permit().await?;
        let app = window.app_handle().clone();
        let (sender, receiver) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            // The user can close the card while macOS asks for permission.
            let started = if window.is_visible().unwrap_or(false) {
                let (app, label) = (window.app_handle().clone(), window.label().to_string());
                let owner = label.clone();
                let tell = move |heard| {
                    let _ = app.emit_to(&label, "asc:dictation", Event { id, heard });
                };
                native::start(id, owner, language.as_deref(), std::sync::Arc::new(tell))
            } else {
                Err("Asc is closed.".into())
            };
            let _ = sender.send(started);
        })
        .map_err(|error| error.to_string())?;
        receiver.await.map_err(|error| error.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    Err("Dictation works only on macOS.".into())
}

/// Turns the microphone off. Without `discard` the last words still arrive.
#[tauri::command]
#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
pub async fn stop_dictation(app: AppHandle, id: Uuid, discard: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let run = |work: fn(Uuid)| {
            app.run_on_main_thread(move || work(id))
                .map_err(|error| error.to_string())
        };
        if !discard {
            run(native::finish)?;
            // The text heard so far must not wait forever for a better one.
            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
        }
        run(native::end)?;
    }
    Ok(())
}

/// A hidden window must not keep listening.
#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
pub fn leave(app: &AppHandle, label: &str) {
    #[cfg(target_os = "macos")]
    {
        let label = label.to_string();
        let _ = app.run_on_main_thread(move || native::leave(&label));
    }
}

#[tauri::command]
pub fn dictation_languages() -> Vec<String> {
    #[cfg(target_os = "macos")]
    return native::languages();
    #[cfg(not(target_os = "macos"))]
    Vec::new()
}

#[cfg(target_os = "macos")]
mod native {
    use super::{Heard, Spoken};
    use block2::RcBlock;
    use objc2::{
        exception::catch,
        rc::Retained,
        runtime::{Bool, NSObjectProtocol, ProtocolObject},
        AnyThread,
    };
    use objc2_av_foundation::{AVCaptureDevice, AVMediaTypeAudio};
    use objc2_avf_audio::{
        AVAudioEngine, AVAudioEngineConfigurationChangeNotification, AVAudioPCMBuffer, AVAudioTime,
    };
    use objc2_foundation::{
        NSError, NSLocale, NSNotification, NSNotificationCenter, NSOperationQueue, NSString,
    };
    use objc2_speech::{
        SFSpeechAudioBufferRecognitionRequest, SFSpeechRecognitionResult, SFSpeechRecognitionTask,
        SFSpeechRecognizer, SFSpeechRecognizerAuthorizationStatus,
    };
    use std::{
        cell::{Cell, RefCell},
        panic::AssertUnwindSafe,
        ptr::NonNull,
        sync::Arc,
        time::{Duration, Instant},
    };
    use tokio::sync::oneshot;
    use uuid::Uuid;

    /// Called from the main thread and from the thread of the microphone.
    pub type Tell = Arc<dyn Fn(Heard) + Send + Sync>;

    thread_local! {
        /// One microphone, so one dictation at a time. It lives on the main thread.
        static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) };
    }

    struct Session {
        id: Uuid,
        /// The label of the window with the text.
        owner: String,
        recognizer: Retained<SFSpeechRecognizer>,
        spoken: Spoken,
        input: Option<Input>,
        /// Counts the inputs, because an old one can still report something.
        turn: u32,
        since: Instant,
        stopping: bool,
        tell: Tell,
    }

    /// The microphone and the recognition of what it hears.
    struct Input {
        engine: Retained<AVAudioEngine>,
        request: Retained<SFSpeechAudioBufferRecognitionRequest>,
        task: Retained<SFSpeechRecognitionTask>,
        observer: Retained<ProtocolObject<dyn NSObjectProtocol>>,
    }

    impl Input {
        fn close(&self) {
            // SAFETY: The engine belongs to this input. Removing a tap twice does nothing.
            unsafe {
                self.engine.inputNode().removeTapOnBus(0);
                self.engine.stop();
                self.request.endAudio();
            }
        }
    }

    impl Drop for Input {
        fn drop(&mut self) {
            // SAFETY: The observer came from this notification center.
            unsafe {
                NSNotificationCenter::defaultCenter().removeObserver((*self.observer).as_ref());
                self.close();
                self.task.cancel();
            }
        }
    }

    /// Asks for the microphone and speech recognition. macOS shows each question once.
    pub async fn permit() -> Result<(), String> {
        let blocked = |what: &str| {
            format!(
                "Allow Asc to use {what} in System Settings → Privacy & Security, then try again."
            )
        };
        if !ask_microphone().await.unwrap_or(false) {
            return Err(blocked("the microphone"));
        }
        if !ask_recognition().await.unwrap_or(false) {
            return Err(blocked("speech recognition"));
        }
        Ok(())
    }

    // Blocks cannot move to another thread, so these are not asynchronous themselves.
    fn ask_microphone() -> oneshot::Receiver<bool> {
        let (sender, receiver) = oneshot::channel();
        let sender = Cell::new(Some(sender));
        let answer = RcBlock::new(move |allowed: Bool| {
            sender.take().map(|sender| sender.send(allowed.as_bool()));
        });
        // SAFETY: The constant is a valid media type and Info.plist has the reason.
        unsafe {
            if let Some(audio) = AVMediaTypeAudio {
                AVCaptureDevice::requestAccessForMediaType_completionHandler(audio, &answer);
            }
        }
        receiver
    }

    fn ask_recognition() -> oneshot::Receiver<bool> {
        let (sender, receiver) = oneshot::channel();
        let sender = Cell::new(Some(sender));
        let answer = RcBlock::new(move |status| {
            let allowed = status == SFSpeechRecognizerAuthorizationStatus::Authorized;
            sender.take().map(|sender| sender.send(allowed));
        });
        // SAFETY: Info.plist has the reason that this call requires.
        unsafe { SFSpeechRecognizer::requestAuthorization(&answer) };
        receiver
    }

    pub fn languages() -> Vec<String> {
        // SAFETY: Reads a list that does not depend on any state.
        let locales = unsafe { SFSpeechRecognizer::supportedLocales() };
        let mut languages: Vec<String> = locales
            .iter()
            .map(|locale| locale.localeIdentifier().to_string().replace('_', "-"))
            .collect();
        languages.sort();
        languages
    }

    fn recognizer(language: Option<&str>) -> Option<Retained<SFSpeechRecognizer>> {
        let create = |language: &NSString| {
            let locale = NSLocale::initWithLocaleIdentifier(NSLocale::alloc(), language);
            // SAFETY: Returns nothing for a language it does not know.
            unsafe { SFSpeechRecognizer::initWithLocale(SFSpeechRecognizer::alloc(), &locale) }
        };
        match language {
            Some(language) => create(&NSString::from_str(language)),
            // The current locale follows the languages of the app, and Asc has only English.
            None => NSLocale::preferredLanguages()
                .iter()
                .find_map(|language| create(&language)),
        }
    }

    /// Replaces a dictation in another window. Call on the main thread, like all below.
    pub fn start(
        id: Uuid,
        owner: String,
        language: Option<&str>,
        tell: Tell,
    ) -> Result<(), String> {
        let recognizer = recognizer(language).ok_or("macOS cannot recognize this language.")?;
        // SAFETY: Reads a property.
        if !unsafe { recognizer.isAvailable() } {
            return Err("Speech recognition is not available right now.".into());
        }
        if let Some(previous) = SESSION.take() {
            previous.done(None);
        }
        let mut session = Session {
            id,
            owner,
            recognizer,
            spoken: Spoken::default(),
            input: None,
            turn: 0,
            since: Instant::now(),
            stopping: false,
            tell,
        };
        session.listen()?;
        SESSION.set(Some(session));
        Ok(())
    }

    /// Turns the microphone off and waits for the last words.
    pub fn finish(id: Uuid) {
        SESSION.with_borrow_mut(|session| {
            if let Some(session) = session.as_mut().filter(|session| session.id == id) {
                session.stopping = true;
                if let Some(input) = &session.input {
                    input.close();
                }
            }
        });
    }

    pub fn end(id: Uuid) {
        end_if(|session| session.id == id);
    }

    pub fn leave(owner: &str) {
        end_if(|session| session.owner == owner);
    }

    fn end_if(matches: impl FnOnce(&mut Session) -> bool) {
        if let Some(session) = SESSION.with_borrow_mut(|session| session.take_if(matches)) {
            session.done(None);
        }
    }

    /// Starts again with the same text after the system ended a recognition.
    fn resume(session: &mut Option<Session>) -> Option<(Session, Option<String>)> {
        let current = session.as_mut()?;
        // A recognition that ends at once would start again without end.
        let result = if current.since.elapsed() < Duration::from_secs(1) {
            Err("Speech recognition stopped.".into())
        } else {
            current.listen()
        };
        let error = result.err()?;
        Some((session.take()?, Some(error)))
    }

    /// Runs a change of the session and tells the page if that ended it.
    fn update(
        id: Uuid,
        turn: u32,
        change: impl FnOnce(&mut Option<Session>) -> Option<(Session, Option<String>)>,
    ) {
        let ended = SESSION.with(|session| {
            // An input that closes can report that before the change is over.
            let mut session = session.try_borrow_mut().ok()?;
            let current = session.as_ref()?;
            if current.id != id || current.turn != turn {
                return None;
            }
            change(&mut session)
        });
        if let Some((session, error)) = ended {
            session.done(error);
        }
    }

    fn heard(
        id: Uuid,
        turn: u32,
        result: Option<&SFSpeechRecognitionResult>,
        error: Option<&NSError>,
    ) {
        update(id, turn, |session| {
            let current = session.as_mut()?;
            let mut last = error.is_some();
            if let Some(result) = result {
                // SAFETY: Reads properties of a finished result.
                let (text, complete) = unsafe {
                    last |= result.isFinal();
                    let paused = result.speechRecognitionMetadata().is_some();
                    (result.bestTranscription().formattedString(), paused)
                };
                current.spoken.hear(&text.to_string(), complete || last);
                (current.tell)(Heard::Text {
                    text: current.spoken.text(),
                });
            }
            // This code means that there was only silence.
            let error = error.filter(|error| error.code() != 1110);
            match error {
                _ if !last => None,
                _ if current.stopping => Some((session.take()?, None)),
                Some(error) => {
                    let error = error.localizedDescription();
                    Some((
                        session.take()?,
                        Some(format!("Speech recognition failed: {error}")),
                    ))
                }
                None => resume(session),
            }
        });
    }

    impl Session {
        fn listen(&mut self) -> Result<(), String> {
            // The previous input has to release the microphone first.
            self.input = None;
            self.turn += 1;
            self.since = Instant::now();
            self.spoken.close();
            self.input = Some(self.open()?);
            Ok(())
        }

        fn open(&self) -> Result<Input, String> {
            let (id, turn) = (self.id, self.turn);
            // SAFETY: These objects are new and only the main thread uses them, except for
            // adding audio, which Apple allows from the thread of the tap.
            unsafe {
                let engine = AVAudioEngine::new();
                let node = engine.inputNode();
                let format = node.outputFormatForBus(0);
                if format.sampleRate() <= 0. || format.channelCount() == 0 {
                    return Err("Asc found no microphone.".into());
                }

                let request = SFSpeechAudioBufferRecognitionRequest::new();
                request.setShouldReportPartialResults(true);
                request.setAddsPunctuation(true);
                // Apple gets the recording only for a language that this Mac does not know.
                request
                    .setRequiresOnDeviceRecognition(self.recognizer.supportsOnDeviceRecognition());

                let (target, tell) = (request.clone(), self.tell.clone());
                let tap = RcBlock::new(
                    move |buffer: NonNull<AVAudioPCMBuffer>, _: NonNull<AVAudioTime>| {
                        let buffer = buffer.as_ref();
                        target.appendAudioPCMBuffer(buffer);
                        tell(Heard::Level {
                            value: loudness(buffer),
                        });
                    },
                );
                catch(AssertUnwindSafe(|| {
                    node.installTapOnBus_bufferSize_format_block(
                        0,
                        1024,
                        Some(&format),
                        RcBlock::as_ptr(&tap),
                    );
                }))
                .map_err(|_| "Asc could not use this microphone.")?;

                let changed = RcBlock::new(move |_: NonNull<NSNotification>| {
                    // The engine must not close inside its own notification.
                    let restart = RcBlock::new(move || {
                        update(id, turn, |session| {
                            if session.as_ref()?.stopping {
                                return None;
                            }
                            let result = session.as_mut()?.listen();
                            let error = result.err()?;
                            Some((session.take()?, Some(error)))
                        });
                    });
                    NSOperationQueue::mainQueue().addOperationWithBlock(&restart);
                });
                let observer = NSNotificationCenter::defaultCenter()
                    .addObserverForName_object_queue_usingBlock(
                        Some(AVAudioEngineConfigurationChangeNotification),
                        Some(&engine),
                        None,
                        &changed,
                    );
                let results = RcBlock::new(
                    move |result: *mut SFSpeechRecognitionResult, error: *mut NSError| {
                        heard(id, turn, result.as_ref(), error.as_ref());
                    },
                );
                let task = self
                    .recognizer
                    .recognitionTaskWithRequest_resultHandler(&request, &results);
                let input = Input {
                    engine,
                    request,
                    task,
                    observer,
                };
                input.engine.prepare();
                input.engine.startAndReturnError().map_err(|error| {
                    format!(
                        "The microphone did not start: {}",
                        error.localizedDescription()
                    )
                })?;
                Ok(input)
            }
        }

        fn done(self, error: Option<String>) {
            (self.tell)(Heard::Done {
                text: self.spoken.text(),
                error,
            });
        }
    }

    /// The effective volume of the first channel.
    fn loudness(buffer: &AVAudioPCMBuffer) -> f32 {
        // SAFETY: The buffer has `frameLength` samples in each channel, or no such channels.
        let samples = unsafe {
            let channels = buffer.floatChannelData();
            let length = buffer.frameLength() as usize;
            if channels.is_null() || length == 0 {
                return 0.;
            }
            std::slice::from_raw_parts((*channels).as_ptr(), length * buffer.stride())
                .iter()
                .step_by(buffer.stride())
        };
        let count = samples.len() as f32;
        let power: f32 = samples.map(|sample| sample * sample).sum();
        (power / count).sqrt().min(1.)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Results that macOS 26 gives for Polish speech with two pauses.
    #[test]
    fn a_pause_does_not_erase_what_was_said_before() {
        let mut spoken = Spoken::default();
        spoken.hear("Wyjaśnij mi co", false);
        spoken.hear("Wyjaśnij mi co robi ten fragment kodu", true);
        spoken.hear("Potem", false);
        assert_eq!(spoken.text(), "Wyjaśnij mi co robi ten fragment kodu Potem");
        spoken.hear("Potem zaproponuj krótszą wersję", true);
        spoken.hear("", true);
        assert_eq!(
            spoken.text(),
            "Wyjaśnij mi co robi ten fragment kodu Potem zaproponuj krótszą wersję"
        );
    }

    #[test]
    fn an_empty_last_result_keeps_the_words_before_it() {
        let mut spoken = Spoken::default();
        spoken.hear("Otwórz plik", false);
        spoken.hear("", true);
        assert_eq!(spoken.text(), "Otwórz plik");
        assert_eq!(Spoken::default().text(), "");
    }
}
