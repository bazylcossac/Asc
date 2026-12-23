//! Starts a capture when Cmd (Ctrl on Windows) is held alone for a moment.
//!
//! A system shortcut needs a normal key, so this reads the state of the keyboard instead.
//! It sees only that something was pressed, never what was typed.

use crate::store::Store;
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(any(target_os = "macos", windows, test))]
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

pub const SUPPORTED: bool = cfg!(any(target_os = "macos", windows));

/// How long the key must be held, in milliseconds. Zero turns the gesture off.
pub struct Hold(AtomicU64);

#[cfg(any(target_os = "macos", windows, test))]
#[derive(Clone, Copy, Default)]
struct Input {
    /// The key of the gesture is down.
    held: bool,
    /// Another key, a click or a scroll happened since the last reading.
    other: bool,
    /// How long ago the key went down, if the system tells. It counts from the first reading.
    age: Duration,
}

#[cfg(any(target_os = "macos", windows, test))]
#[derive(Default)]
struct Press {
    since: Option<Instant>,
    /// The key already served a shortcut or a capture, so it has to be released first.
    spent: bool,
}

#[cfg(any(target_os = "macos", windows, test))]
impl Press {
    /// Returns true once, when the key was held alone for long enough.
    fn step(&mut self, input: Input, now: Instant, delay: Duration) -> bool {
        if !input.held {
            *self = Self::default();
            return false;
        }
        let since = *self
            .since
            .get_or_insert_with(|| now.checked_sub(input.age).unwrap_or(now));
        self.spent |= input.other;
        let complete = !self.spent && now.duration_since(since) >= delay;
        self.spent |= complete;
        complete
    }

    /// The time to the next reading. The last one comes exactly when the delay ends.
    fn pause(&self, now: Instant, delay: Duration, idle: Duration) -> Duration {
        const HELD: Duration = Duration::from_millis(25);
        match self.since {
            None => idle,
            Some(_) if self.spent => HELD,
            Some(since) => (since + delay)
                .saturating_duration_since(now)
                .clamp(Duration::from_millis(1), HELD),
        }
    }
}

pub fn start(app: &AppHandle, delay: u64) {
    app.manage(Hold(AtomicU64::new(delay)));
    #[cfg(any(target_os = "macos", windows))]
    {
        let app = app.clone();
        std::thread::spawn(move || watch(&app));
    }
}

#[cfg(any(target_os = "macos", windows))]
fn watch(app: &AppHandle) {
    let mut keys = keys::Keys::new();
    let mut press = Press::default();
    loop {
        let delay = Duration::from_millis(app.state::<Hold>().0.load(Ordering::Relaxed));
        let input = keys.read();
        if delay.is_zero() {
            // Turning the gesture on must not count a key that is already down.
            press.spent = true;
            keys.wait(Duration::from_millis(500));
            continue;
        }
        if press.step(input, Instant::now(), delay) && !keys::in_game() {
            let target = app.clone();
            let _ = app.run_on_main_thread(move || crate::capture::start(target));
        }
        keys.wait(press.pause(Instant::now(), delay, keys::IDLE));
    }
}

#[tauri::command(async)]
pub fn set_hold(app: AppHandle, delay: u64) -> Result<u64, String> {
    if delay != 0 && !(300..=3000).contains(&delay) {
        return Err("Choose a time between 0.3 and 3 seconds.".into());
    }
    app.state::<Store>().update(|data| {
        data.settings.hold_delay = delay;
        Ok(())
    })?;
    app.state::<Hold>().0.store(delay, Ordering::Relaxed);
    Ok(delay)
}

#[cfg(target_os = "macos")]
mod keys {
    use super::{Duration, Input};
    use objc2::{rc::Retained, runtime::ProtocolObject};
    use objc2_foundation::{ns_string, NSActivityOptions, NSObjectProtocol, NSProcessInfo};

    // These functions need no permission. They report modifiers and the number of events.
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceFlagsState(source: i32) -> u64;
        fn CGEventSourceButtonState(source: i32, button: u32) -> bool;
        fn CGEventSourceCounterForEventType(source: i32, event: u32) -> u32;
        fn CGEventSourceSecondsSinceLastEventType(source: i32, event: u32) -> f64;
    }

    const SESSION: i32 = 0;
    const COMMAND: u64 = 1 << 20;
    /// Shift, Control, Option and Fn.
    const OTHERS: u64 = 1 << 17 | 1 << 18 | 1 << 19 | 1 << 23;
    /// Left, right and other mouse buttons, a key and a scroll.
    const EVENTS: [u32; 5] = [1, 3, 25, 10, 22];
    const MODIFIER_CHANGED: u32 = 12;

    pub const IDLE: Duration = Duration::from_millis(80);

    pub struct Keys {
        counts: [u32; 5],
        /// Without this, macOS slows down the timers of an app that has no window.
        _awake: Retained<ProtocolObject<dyn NSObjectProtocol>>,
    }

    impl Keys {
        pub fn new() -> Self {
            Self {
                counts: Self::count(),
                _awake: NSProcessInfo::processInfo().beginActivityWithOptions_reason(
                    NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
                    ns_string!("Waiting for the capture key"),
                ),
            }
        }

        fn count() -> [u32; 5] {
            // SAFETY: Reads a counter of the current session for a valid event type.
            EVENTS.map(|event| unsafe { CGEventSourceCounterForEventType(SESSION, event) })
        }

        pub fn read(&mut self) -> Input {
            // SAFETY: These functions only read the state of the current session.
            let (flags, dragging, age) = unsafe {
                (
                    CGEventSourceFlagsState(SESSION),
                    (0..3).any(|button| CGEventSourceButtonState(SESSION, button)),
                    CGEventSourceSecondsSinceLastEventType(SESSION, MODIFIER_CHANGED),
                )
            };
            let counts = Self::count();
            let changed = counts != self.counts;
            self.counts = counts;
            Input {
                held: flags & COMMAND != 0,
                other: flags & OTHERS != 0 || dragging || changed,
                // The key was up at the previous reading, so a longer time cannot be right.
                age: Duration::try_from_secs_f64(age)
                    .map_or(Duration::ZERO, |age| age.min(2 * IDLE)),
            }
        }

        pub fn wait(&mut self, time: Duration) {
            std::thread::sleep(time);
        }
    }

    pub fn in_game() -> bool {
        false
    }
}

#[cfg(windows)]
mod keys {
    use super::{Duration, Input};
    use std::{
        ptr::{null, null_mut},
        sync::atomic::{AtomicBool, Ordering},
    };
    use windows_sys::Win32::{
        Foundation::{LPARAM, LRESULT, WPARAM},
        UI::{
            Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_LCONTROL, VK_RCONTROL},
            Shell::{SHQueryUserNotificationState, QUNS_RUNNING_D3D_FULL_SCREEN},
            WindowsAndMessaging::{
                CallNextHookEx, MsgWaitForMultipleObjects, PeekMessageW, SetWindowsHookExW,
                UnhookWindowsHookEx, HHOOK, MSG, PM_REMOVE, QS_ALLINPUT, WH_MOUSE_LL,
                WM_MOUSEHWHEEL, WM_MOUSEWHEEL,
            },
        },
    };

    pub const IDLE: Duration = Duration::from_millis(40);

    static SCROLLED: AtomicBool = AtomicBool::new(false);

    /// The wheel has no state to read, and Ctrl with the wheel is the usual way to zoom.
    /// The hook exists only while Ctrl is down, so it does not slow the mouse down otherwise.
    struct Wheel(HHOOK);

    impl Wheel {
        fn new() -> Option<Self> {
            // SAFETY: The callback lives as long as the program and this thread reads messages.
            let hook = unsafe { SetWindowsHookExW(WH_MOUSE_LL, Some(notice), null_mut(), 0) };
            (!hook.is_null()).then_some(Self(hook))
        }
    }

    impl Drop for Wheel {
        fn drop(&mut self) {
            // SAFETY: The hook was created in `new` and is removed once.
            unsafe { UnhookWindowsHookEx(self.0) };
        }
    }

    unsafe extern "system" fn notice(code: i32, message: WPARAM, data: LPARAM) -> LRESULT {
        if code >= 0 && [WM_MOUSEWHEEL, WM_MOUSEHWHEEL].contains(&(message as u32)) {
            SCROLLED.store(true, Ordering::Relaxed);
        }
        CallNextHookEx(null_mut(), code, message, data)
    }

    pub struct Keys {
        wheel: Option<Wheel>,
    }

    impl Keys {
        pub fn new() -> Self {
            Self { wheel: None }
        }

        pub fn read(&mut self) -> Input {
            // SAFETY: Reads the state of a valid virtual key.
            let state = |key: u16| unsafe { GetAsyncKeyState(i32::from(key)) };
            let held = state(VK_CONTROL) < 0;
            let mut other = SCROLLED.swap(false, Ordering::Relaxed);
            // The range includes mouse buttons, and Alt, which AltGr presses with Ctrl.
            for key in 1..=0xFE {
                // Every key is read, because that also clears its last press.
                let pressed = state(key) != 0;
                other |= pressed && ![VK_CONTROL, VK_LCONTROL, VK_RCONTROL].contains(&key);
            }
            if !held {
                self.wheel = None;
            } else if self.wheel.is_none() {
                self.wheel = Wheel::new();
            }
            Input {
                held,
                other,
                age: Duration::ZERO,
            }
        }

        /// Wakes up early for the mouse, so the hook never holds the cursor back.
        pub fn wait(&mut self, time: Duration) {
            // SAFETY: Waits for messages of this thread only and removes them.
            unsafe {
                MsgWaitForMultipleObjects(0, null(), 0, time.as_millis() as u32, QS_ALLINPUT);
                let mut message: MSG = std::mem::zeroed();
                while PeekMessageW(&mut message, null_mut(), 0, 0, PM_REMOVE) != 0 {}
            }
        }
    }

    /// Games often use Ctrl on its own.
    pub fn in_game() -> bool {
        let mut state = 0;
        // SAFETY: Writes the state to a valid pointer.
        let result = unsafe { SHQueryUserNotificationState(&mut state) };
        result == 0 && state == QUNS_RUNNING_D3D_FULL_SCREEN
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DELAY: Duration = Duration::from_millis(1000);
    const IDLE: Input = Input {
        held: false,
        other: false,
        age: Duration::ZERO,
    };
    const HELD: Input = Input {
        held: true,
        other: false,
        age: Duration::ZERO,
    };
    const USED: Input = Input {
        held: true,
        other: true,
        age: Duration::ZERO,
    };

    /// Runs readings at the given times and returns the times that started a capture.
    fn captures(readings: &[(u64, Input)]) -> Vec<u64> {
        let start = Instant::now();
        let mut press = Press::default();
        readings
            .iter()
            .filter(|(time, input)| press.step(*input, start + Duration::from_millis(*time), DELAY))
            .map(|(time, _)| *time)
            .collect()
    }

    #[test]
    fn a_held_key_captures_once_until_it_is_released() {
        let readings = [
            (0, HELD),
            (975, HELD),
            (1000, HELD),
            (1025, HELD),
            (5000, HELD),
            (5025, IDLE),
            (5050, HELD),
            (6050, HELD),
        ];
        assert_eq!(captures(&readings), [1000, 6050]);
    }

    #[test]
    fn the_delay_counts_from_the_press_and_not_from_the_reading() {
        let ms = Duration::from_millis;
        let start = Instant::now() + ms(1000);
        let mut press = Press::default();
        let seen = Input {
            age: ms(70),
            ..HELD
        };
        assert!(!press.step(seen, start, DELAY));
        assert_eq!(press.pause(start, DELAY, ms(80)), ms(25));
        assert_eq!(press.pause(start + ms(920), DELAY, ms(80)), ms(10));
        assert!(!press.step(seen, start + ms(929), DELAY));
        assert!(press.step(seen, start + ms(930), DELAY));
        assert!(!press.step(IDLE, start + ms(955), DELAY));
        assert_eq!(press.pause(start + ms(955), DELAY, ms(80)), ms(80));
    }

    #[test]
    fn a_short_press_does_nothing() {
        let readings = [
            (0, HELD),
            (900, HELD),
            (925, IDLE),
            (950, HELD),
            (1900, HELD),
        ];
        assert!(captures(&readings).is_empty());
    }

    #[test]
    fn a_shortcut_click_or_scroll_uses_up_the_whole_press() {
        assert!(captures(&[(0, USED), (25, HELD), (3000, HELD)]).is_empty());
        assert!(captures(&[(0, HELD), (500, USED), (525, HELD), (3000, HELD)]).is_empty());
        assert!(captures(&[(0, HELD), (1000, USED), (1025, HELD)]).is_empty());
    }
}
