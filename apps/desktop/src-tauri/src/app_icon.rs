use serde::{Deserialize, Serialize};
use tauri::image::Image;

pub const TRAY_ID: &str = "asc-tray";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AppIcon {
    #[default]
    Meadow,
    Fireflies,
    Sunset,
    Aurora,
    Canyon,
    Glacier,
    Sakura,
    Coast,
}

macro_rules! icon_bytes {
    ($name:literal) => {
        include_bytes!(concat!("../../ui/icons/", $name, ".png"))
    };
}

impl AppIcon {
    pub fn image(self) -> tauri::Result<Image<'static>> {
        let bytes: &[u8] = match self {
            Self::Meadow => icon_bytes!("meadow"),
            Self::Fireflies => icon_bytes!("fireflies"),
            Self::Sunset => icon_bytes!("sunset"),
            Self::Aurora => icon_bytes!("aurora"),
            Self::Canyon => icon_bytes!("canyon"),
            Self::Glacier => icon_bytes!("glacier"),
            Self::Sakura => icon_bytes!("sakura"),
            Self::Coast => icon_bytes!("coast"),
        };
        Ok(Image::from_bytes(bytes)?.to_owned())
    }
}
