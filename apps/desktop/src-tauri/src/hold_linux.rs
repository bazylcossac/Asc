//! X11 only. Query the actual keymap so remapped modifiers work too. Listen
//! for brief taps and wheel clicks only while a gesture is in progress.
use super::{Duration, Input, ALT, CTRL, MAIN, SHIFT, SUPER};
use x11rb::{
    connection::Connection,
    protocol::{
        xinput::{ConnectionExt as _, Device, EventMask, XIEventMask},
        xproto::{ConnectionExt as _, Window},
        Event,
    },
    rust_connection::RustConnection,
};

pub const IDLE: Duration = Duration::from_millis(50);
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

pub struct Keys {
    connection: RustConnection,
    root: Window,
    modifiers: [u8; 256],
    listening: bool,
}

impl Keys {
    pub fn new() -> Result<Self> {
        let (connection, screen) = x11rb::connect(None)?;
        let root = connection.setup().roots[screen].root;
        connection.xinput_xi_query_version(2, 0)?.reply()?;
        let mut keys = Self {
            connection,
            root,
            modifiers: [0; 256],
            listening: false,
        };
        keys.remap()?;
        Ok(keys)
    }

    fn remap(&mut self) -> Result<()> {
        let setup = self.connection.setup();
        let first = setup.min_keycode;
        let count = setup.max_keycode - first + 1;
        let mapping = self
            .connection
            .get_keyboard_mapping(first, count)?
            .reply()?;
        for (code, symbols) in (first..=setup.max_keycode).zip(
            mapping
                .keysyms
                .chunks(usize::from(mapping.keysyms_per_keycode)),
        ) {
            // X11 keysyms for the left and right versions of each modifier.
            self.modifiers[usize::from(code)] = match symbols[0] {
                0xffe1 | 0xffe2 => SHIFT,
                0xffe3 | 0xffe4 => CTRL,
                0xffe9 | 0xffea => ALT,
                0xffeb | 0xffec => SUPER,
                _ => 0,
            };
        }
        Ok(())
    }

    fn sample(&mut self, required: u8) -> Result<Input> {
        let regular = required & MAIN != 0;
        let mut input = Input::default();
        let map = self.connection.query_keymap()?.reply()?.keys;
        while let Some(event) = self.connection.poll_for_event()? {
            match event {
                Event::MappingNotify(_) => self.remap()?,
                Event::XinputRawButtonPress(_) => input.other = true,
                Event::XinputRawKeyPress(key) if !regular => {
                    input.other |= self
                        .modifiers
                        .get(key.detail as usize)
                        .copied()
                        .unwrap_or(0)
                        & required
                        == 0;
                }
                _ => {}
            }
        }
        for (code, &bit) in self.modifiers.iter().enumerate() {
            if map[code / 8] & (1 << (code % 8)) != 0 {
                if bit == 0 && regular && input.down & MAIN == 0 {
                    input.down |= MAIN;
                } else {
                    input.down |= bit;
                    input.other |= bit == 0;
                }
            }
        }
        let active = input.down & required != 0;
        if active != self.listening {
            let mask = if active && regular {
                vec![XIEventMask::RAW_BUTTON_PRESS]
            } else if active {
                vec![XIEventMask::RAW_KEY_PRESS | XIEventMask::RAW_BUTTON_PRESS]
            } else {
                vec![]
            };
            self.connection
                .xinput_xi_select_events(
                    self.root,
                    &[EventMask {
                        deviceid: Device::ALL_MASTER.into(),
                        mask,
                    }],
                )?
                .check()?;
            self.listening = active;
        }
        if active {
            // Core button bits 8–12 include a drag that began before the hold.
            let pointer = self.connection.query_pointer(self.root)?.reply()?;
            input.other |= u16::from(pointer.mask) & 0x1f00 != 0;
        }
        Ok(input)
    }

    pub fn read(&mut self, required: u8) -> Input {
        self.sample(required).unwrap_or_default()
    }

    pub fn wait(&mut self, time: Duration) {
        std::thread::sleep(time);
    }
}

pub fn in_game() -> bool {
    false
}
