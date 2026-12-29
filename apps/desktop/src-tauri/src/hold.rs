//! Register shortcuts with a regular key through the same system service as
//! instant capture. Modifier-only holds use the native modifier state directly.

use crate::store::{Settings, Store};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

const SHIFT: u8 = 1;
const CTRL: u8 = 2;
const ALT: u8 = 4;
const SUPER: u8 = 8;
const MAIN: u8 = 16;
pub const CONFLICT: &str = "Choose different shortcuts for instant capture and hold to capture.";

fn modifiers(keys: &str) -> Option<u8> {
    keys.split('+').try_fold(0, |mask, part| {
        let bit = match part {
            "Ctrl" => CTRL,
            "Alt" => ALT,
            "Shift" => SHIFT,
            "Super" => SUPER,
            _ => return None,
        };
        (mask & bit == 0).then_some(mask | bit)
    })
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Gesture {
    required: u8,
    delay: Duration,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Binding {
    gesture: Gesture,
    shortcut: Option<Shortcut>,
    pressed: Option<Instant>,
    recording: bool,
}

impl Binding {
    fn new(keys: &str, delay: u64) -> Result<Self, String> {
        let invalid = "Invalid keyboard shortcut.";
        let (required, shortcut) = if let Some(mask) = modifiers(keys) {
            (mask, None)
        } else {
            let (mods, _) = keys.rsplit_once('+').ok_or(invalid)?;
            let mask = modifiers(mods).ok_or(invalid)?;
            let shortcut = keys.parse::<Shortcut>().map_err(|_| invalid)?;
            (mask | MAIN, Some(shortcut))
        };
        Ok(Self {
            gesture: Gesture {
                required,
                delay: Duration::from_millis(delay),
            },
            shortcut,
            pressed: None,
            recording: false,
        })
    }

    fn registered(&self) -> Option<Shortcut> {
        self.shortcut.filter(|_| !self.gesture.delay.is_zero())
    }

    fn active(&self) -> bool {
        !self.recording
            && !self.gesture.delay.is_zero()
            && (self.shortcut.is_none() || self.pressed.is_some())
    }

    fn event(&mut self, shortcut: &Shortcut, state: ShortcutState) -> bool {
        if self.registered().as_ref() != Some(shortcut) {
            return false;
        }
        if state == ShortcutState::Pressed {
            self.pressed.get_or_insert_with(Instant::now);
        } else {
            self.pressed = None;
        }
        true
    }
}

struct Hold {
    binding: Mutex<Binding>,
    wake: Condvar,
    error: Mutex<Option<String>>,
}

#[derive(Clone, Copy, Default)]
struct Input {
    down: u8,
    /// Another key, a click or a scroll happened since the last reading.
    other: bool,
    /// How long ago the key went down, if the system tells. It counts from the first reading.
    age: Duration,
}

#[derive(Default)]
struct Press {
    since: Option<Instant>,
    /// The key already served a shortcut or a capture, so it has to be released first.
    spent: bool,
}

impl Press {
    /// Count from the last required key. Releasing another key after a shortcut
    /// must not turn the remaining modifiers into a new gesture.
    fn step(&mut self, input: Input, now: Instant, gesture: Gesture) -> bool {
        // A registered combination starts complete. Releasing a modifier
        // cancels it even when the OS reports key-up only for the regular key.
        if gesture.required & MAIN != 0 && input.down != gesture.required {
            self.spent = true;
            return false;
        }
        if input.down & gesture.required == 0 {
            *self = Self::default();
            return false;
        }
        self.spent |= input.other || input.down & !gesture.required != 0;
        if input.down != gesture.required {
            self.since = None;
            return false;
        }
        let since = *self
            .since
            .get_or_insert_with(|| now.checked_sub(input.age).unwrap_or(now));
        let complete = !self.spent && now.duration_since(since) >= gesture.delay;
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

pub fn supported(app: &AppHandle) -> bool {
    app.try_state::<Hold>().is_some()
}

pub fn error(app: &AppHandle) -> Option<String> {
    app.try_state::<Hold>()?.error.lock().ok()?.clone()
}

pub fn handle(app: &AppHandle, shortcut: &Shortcut, state: ShortcutState) -> bool {
    let Some(hold) = app.try_state::<Hold>() else {
        return false;
    };
    let mut binding = hold.binding.lock().unwrap();
    if binding.recording {
        if state == ShortcutState::Pressed {
            let is_hold = binding.registered().as_ref() == Some(shortcut);
            drop(binding);
            let _ = app.emit_to("main", "asc:shortcut-in-use", is_hold);
        }
        return true;
    }
    let handled = binding.event(shortcut, state);
    if handled {
        hold.wake.notify_one();
    }
    handled
}

#[tauri::command]
pub fn record_shortcut(app: AppHandle, recording: bool) {
    set_recording(&app, recording);
}

pub fn set_recording(app: &AppHandle, recording: bool) {
    if let Some(hold) = app.try_state::<Hold>() {
        let mut binding = hold.binding.lock().unwrap();
        if binding.recording == recording {
            return;
        }
        binding.recording = recording;
        binding.pressed = None;
        hold.wake.notify_one();
    }
}

pub fn start(app: &AppHandle, settings: &Settings) {
    if crate::wayland() {
        return;
    }
    #[cfg(target_os = "linux")]
    let Ok(keys) = keys::Keys::new() else {
        return;
    };
    let binding = Binding::new(&settings.hold_keys, settings.hold_delay).unwrap_or_else(|_| {
        Binding::new(&Settings::default().hold_keys, settings.hold_delay).unwrap()
    });
    let error = binding.registered().and_then(|shortcut| {
        app.global_shortcut()
            .register(shortcut)
            .err()
            .map(|error| format!("Could not register shortcut: {error}"))
    });
    app.manage(Hold {
        binding: Mutex::new(binding),
        wake: Condvar::new(),
        error: Mutex::new(error),
    });
    let app = app.clone();
    std::thread::spawn(move || {
        #[cfg(not(target_os = "linux"))]
        let keys = keys::Keys::new();
        watch(&app, keys, binding);
    });
}

#[cfg(target_os = "linux")]
#[path = "hold_linux.rs"]
mod keys;

fn watch(app: &AppHandle, mut keys: keys::Keys, mut binding: Binding) {
    let hold = app.state::<Hold>();
    let mut press = Press::default();
    loop {
        let current = *hold.binding.lock().unwrap();
        if current != binding {
            binding = current;
            // Wait for release if the new combination is already down.
            press = Press {
                spent: binding.shortcut.is_none(),
                since: binding.pressed,
            };
            // Mouse counters and Windows' recent-key bits can include activity
            // from before a registered shortcut woke this watcher.
            if binding.pressed.is_some() {
                keys.read(0);
            }
        }
        if !binding.active() {
            // Drop any temporary mouse or X11 subscription, then stop polling input.
            keys.read(0);
            let current = hold.binding.lock().unwrap();
            let _waiting = hold
                .wake
                .wait_while(current, |binding| !binding.active())
                .unwrap();
            continue;
        }
        let gesture = binding.gesture;
        let input = keys.read(gesture.required);
        if press.step(input, Instant::now(), gesture) && !keys::in_game() {
            let target = app.clone();
            let _ = app.run_on_main_thread(move || {
                if *target.state::<Hold>().binding.lock().unwrap() == binding {
                    crate::capture::start(target);
                }
            });
        }
        keys.wait(press.pause(Instant::now(), gesture.delay, keys::IDLE));
    }
}

#[tauri::command]
pub fn set_hold(app: AppHandle, delay: u64, keys: String) -> Result<(), String> {
    let binding = Binding::new(&keys, delay)?;
    if delay != 0 && !(300..=3000).contains(&delay) {
        return Err("Choose a time between 0.3 and 3 seconds.".into());
    }
    let hold = app
        .try_state::<Hold>()
        .ok_or("Invalid keyboard shortcut.")?;
    let store = app.state::<Store>();
    if binding.shortcut.is_some() && binding.shortcut == store.settings()?.shortcut.parse().ok() {
        return Err(CONFLICT.into());
    }
    let previous = hold.binding.lock().unwrap().registered();
    let mut error = hold.error.lock().unwrap();
    crate::replace_registration(&app, previous, binding.registered(), &mut error, || {
        store.update(|data| {
            data.settings.hold_keys = keys;
            data.settings.hold_delay = delay;
            Ok(())
        })
    })?;
    *hold.binding.lock().unwrap() = binding;
    hold.wake.notify_one();
    Ok(())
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
    const FN: u64 = 1 << 23;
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

        pub fn read(&mut self, required: u8) -> Input {
            // SAFETY: These functions only read the state of the current session.
            let (flags, dragging, age) = unsafe {
                (
                    CGEventSourceFlagsState(SESSION),
                    (0..3).any(|button| CGEventSourceButtonState(SESSION, button)),
                    CGEventSourceSecondsSinceLastEventType(SESSION, MODIFIER_CHANGED),
                )
            };
            let counts = Self::count();
            // The registered shortcut supplies press/release, including across
            // auto-repeat. Ignore its keyboard counter and still check the mouse.
            let regular = required & super::MAIN;
            let changed = if regular != 0 {
                counts[..3] != self.counts[..3] || counts[4] != self.counts[4]
            } else {
                counts != self.counts
            };
            self.counts = counts;
            Input {
                // CGEventFlags bits 17–20 are Shift, Control, Option and Command.
                down: ((flags >> 17) & 0xf) as u8 | regular,
                // Function and arrow keys can set Fn themselves.
                other: (regular == 0 && flags & FN != 0) || dragging || changed,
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
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, VK_CONTROL, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_LWIN, VK_MENU,
                VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT,
            },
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
    /// Install the hook only during a potential gesture.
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

        pub fn read(&mut self, required: u8) -> Input {
            let mut down = 0;
            let mut other = SCROLLED.swap(false, Ordering::Relaxed);
            let mut right_alt = false;
            let regular = required & super::MAIN != 0;
            for key in 1..=0xFE {
                // SAFETY: Valid virtual key, including mouse buttons. The low bit
                // also catches short taps that ended between two readings.
                let state = unsafe { GetAsyncKeyState(i32::from(key)) };
                let bit = match key {
                    VK_CONTROL | VK_LCONTROL | VK_RCONTROL => super::CTRL,
                    VK_SHIFT | VK_LSHIFT | VK_RSHIFT => super::SHIFT,
                    VK_MENU | VK_LMENU | VK_RMENU => super::ALT,
                    VK_LWIN | VK_RWIN => super::SUPER,
                    // The system already matched the main key. Any additional
                    // key or mouse button interrupts the hold.
                    _ if regular && key > 6 && state < 0 && down & super::MAIN == 0 => super::MAIN,
                    _ => 0,
                };
                if state < 0 {
                    down |= bit;
                    right_alt |= key == VK_RMENU;
                }
                other |= state != 0 && required & bit == 0;
            }
            // AltGr synthesizes Ctrl + right Alt on international layouts.
            other |= right_alt && down & super::CTRL != 0;
            if down & required == 0 {
                self.wheel = None;
            } else if self.wheel.is_none() {
                self.wheel = Wheel::new();
            }
            Input {
                down,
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
    const GESTURE: Gesture = Gesture {
        required: CTRL,
        delay: DELAY,
    };
    const IDLE: Input = Input {
        down: 0,
        other: false,
        age: Duration::ZERO,
    };
    const HELD: Input = Input {
        down: CTRL,
        other: false,
        age: Duration::ZERO,
    };
    const USED: Input = Input {
        down: CTRL,
        other: true,
        age: Duration::ZERO,
    };

    /// Runs readings at the given times and returns the times that started a capture.
    fn captures(readings: &[(u64, Input)]) -> Vec<u64> {
        let start = Instant::now();
        let mut press = Press::default();
        readings
            .iter()
            .filter(|(time, input)| {
                press.step(*input, start + Duration::from_millis(*time), GESTURE)
            })
            .map(|(time, _)| *time)
            .collect()
    }

    #[test]
    fn registered_shortcut_tracks_one_press_and_stops_on_release() {
        let mut binding = Binding::new("Ctrl+Shift+K", 300).unwrap();
        let shortcut = "Ctrl+Shift+K".parse().unwrap();
        assert_eq!(binding.registered(), Some(shortcut));
        assert!(!binding.active());
        assert!(!binding.event(&"Ctrl+Shift+9".parse().unwrap(), ShortcutState::Pressed));
        assert!(binding.event(&shortcut, ShortcutState::Pressed));
        let since = binding.pressed.unwrap();
        assert!(binding.active());
        assert!(binding.event(&shortcut, ShortcutState::Pressed));
        assert_eq!(binding.pressed, Some(since));
        let input = Input {
            down: CTRL | SHIFT | MAIN,
            ..IDLE
        };
        let mut press = Press {
            since: Some(since),
            spent: false,
        };
        assert!(!press.step(input, since + Duration::from_millis(299), binding.gesture));
        assert!(press.step(input, since + Duration::from_millis(300), binding.gesture));
        assert!(!press.step(input, since + DELAY, binding.gesture));
        assert!(binding.event(&shortcut, ShortcutState::Released));
        assert!(!binding.active());
        assert!(binding.pressed.is_none());
    }

    #[test]
    fn releasing_a_modifier_early_cancels_the_registered_shortcut() {
        let binding = Binding::new("Alt+F8", 300).unwrap();
        let mut press = Press::default();
        let start = Instant::now();
        let held = Input {
            down: ALT | MAIN,
            ..IDLE
        };
        assert!(!press.step(held, start, binding.gesture));
        assert!(!press.step(
            Input { down: MAIN, ..IDLE },
            start + Duration::from_millis(50),
            binding.gesture
        ));
        assert!(!press.step(held, start + DELAY, binding.gesture));
    }

    #[test]
    fn holds_accept_modifiers_or_one_shortcut_and_respect_off() {
        for keys in [
            "Alt",
            "Ctrl+Shift",
            "Super+Space",
            "Alt+ArrowDown",
            "Ctrl+9",
            "Ctrl+Alt+K",
        ] {
            let off = Binding::new(keys, 0).unwrap();
            assert!(!off.active());
            assert!(off.registered().is_none());
        }
        for keys in ["", "K", "Ctrl+Ctrl+9", "Alt+K+L", "Ctrl+Unknown", "Alt+"] {
            assert!(Binding::new(keys, 500).is_err());
        }
        assert!(Binding::new("Ctrl+Shift", 500).unwrap().active());
    }

    #[test]
    fn only_distinct_modifiers_form_a_gesture() {
        assert_eq!(modifiers("Super"), Some(SUPER));
        assert_eq!(
            modifiers("Ctrl+Alt+Shift+Super"),
            Some(CTRL | ALT | SHIFT | SUPER)
        );
        for invalid in ["", "Ctrl+", "Ctrl+Ctrl", "Alt+9", "Fn"] {
            assert_eq!(modifiers(invalid), None);
        }
    }

    #[test]
    fn the_last_required_key_starts_the_timer_in_either_order() {
        let gesture = Gesture {
            required: CTRL | SHIFT,
            delay: DELAY,
        };
        let start = Instant::now();
        let both = Input {
            down: CTRL | SHIFT,
            ..IDLE
        };
        for first in [CTRL, SHIFT] {
            let mut press = Press::default();
            let partial = Input {
                down: first,
                ..IDLE
            };
            assert!(!press.step(partial, start, gesture));
            assert!(!press.step(partial, start + DELAY, gesture));
            assert!(!press.step(both, start + DELAY, gesture));
            assert!(press.step(both, start + 2 * DELAY, gesture));
            assert!(!press.step(partial, start + 3 * DELAY, gesture));
            assert!(!press.step(both, start + 4 * DELAY, gesture));
            assert!(!press.step(both, start + 5 * DELAY, gesture));
        }
    }

    #[test]
    fn an_extra_modifier_cancels_the_press_until_release() {
        let extra = Input {
            down: CTRL | ALT,
            ..IDLE
        };
        assert_eq!(
            captures(&[
                (0, extra),
                (10, HELD),
                (1200, HELD),
                (1300, IDLE),
                (1400, HELD),
                (2400, HELD)
            ]),
            [2400]
        );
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
        assert!(!press.step(seen, start, GESTURE));
        assert_eq!(press.pause(start, DELAY, ms(80)), ms(25));
        assert_eq!(press.pause(start + ms(920), DELAY, ms(80)), ms(10));
        assert!(!press.step(seen, start + ms(929), GESTURE));
        assert!(press.step(seen, start + ms(930), GESTURE));
        assert!(!press.step(IDLE, start + ms(955), GESTURE));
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
