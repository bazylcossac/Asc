//! Themes that the user makes or imports. They stay on this computer, in a file of their own.
//!
//! A custom theme lies over the built-in theme, which goes on following the account. So the
//! account never hears of a custom theme, and other devices keep the last built-in one. The page
//! makes the colors and applies the CSS, see `ui/theme-engine.js`. Nothing gets into the file
//! that this module has not checked, because a theme can come from a stranger.

use crate::{app_icon, app_icon::AppIcon, chat::require_chat, store, synced};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, io::Write, path::PathBuf, sync::Mutex};
use tauri::{window::Color, AppHandle, Emitter, Manager, WebviewWindow};
use uuid::Uuid;

const FILE: &str = "themes.json";
const MAX_THEMES: usize = 50;
/// The limits of `ui/theme-file.js` and `ui/theme-engine.js`.
const MAX_NAME: usize = 48;
const MAX_CSS: usize = 100_000;
/// Fills lie on other colors, so they may be see-through.
const FILLS: [&str; 6] = ["border", "edge", "soft", "hover", "active", "track"];
const TOKENS: [&str; 20] = [
    "sidebar",
    "panel",
    "message",
    "foreground",
    "secondary",
    "muted",
    "accent",
    "primary",
    "primary-text",
    "focus",
    "error",
    "error-bar",
    "warn",
    "warn-bar",
    "ok",
    "code-keyword",
    "code-string",
    "code-number",
    "code-title",
    "code-type",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Appearance {
    Dark,
    Light,
}

/// The format of a theme file, described in `docs/themes.md`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Theme {
    name: String,
    appearance: Appearance,
    canvas: String,
    accent: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    colors: BTreeMap<String, String>,
    /// The landscape and the app icon that go with it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scene: Option<AppIcon>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    css: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Saved {
    id: Uuid,
    #[serde(flatten)]
    pub theme: Theme,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Library {
    active: Option<Uuid>,
    themes: Vec<Saved>,
}

fn is_color(value: &str, see_through: bool) -> bool {
    value.strip_prefix('#').is_some_and(|digits| {
        (digits.len() == 6 || see_through && digits.len() == 8)
            && digits.bytes().all(|digit| digit.is_ascii_hexdigit())
    })
}

/// CSS reads `\75 rl(` as `url(`.
fn plain(css: &str) -> String {
    let mut text = String::with_capacity(css.len());
    let mut rest = css.chars().peekable();
    while let Some(char) = rest.next() {
        if char != '\\' {
            text.push(char);
            continue;
        }
        let mut code = String::new();
        while let Some(digit) = rest.next_if(|next| code.len() < 6 && next.is_ascii_hexdigit()) {
            code.push(digit);
        }
        let ended = !code.is_empty();
        if ended {
            let point = u32::from_str_radix(&code, 16).ok().filter(|code| *code > 0);
            text.push(point.and_then(char::from_u32).unwrap_or('\u{fffd}'));
        }
        // One space can end the code. A new line after a backslash is no character.
        if rest.next_if_eq(&'\r').is_some() {
            rest.next_if_eq(&'\n');
        } else if rest
            .next_if(|next| matches!(next, '\n' | '\u{c}') || ended && matches!(next, ' ' | '\t'))
            .is_none()
            && !ended
        {
            text.extend(rest.next());
        }
    }
    text
}

/// True when the CSS could load something from outside the theme. The same check as `loads` in
/// `ui/theme-engine.js`, which explains it.
fn loads(css: &str) -> bool {
    [css.to_ascii_lowercase(), plain(css).to_ascii_lowercase()]
        .iter()
        .any(|text| {
            ["@import", "image-set(", "image(", "src("]
                .iter()
                .any(|name| text.contains(name))
                || text.split("url(").skip(1).any(|address| {
                    let address = address.trim_start_matches([' ', '\t', '\r', '\n', '\u{c}']);
                    let address = address.strip_prefix(['"', '\'']).unwrap_or(address);
                    !["data:image/", "#", "%23"]
                        .iter()
                        .any(|start| address.starts_with(start))
                })
        })
}

impl Theme {
    fn check(&self) -> Result<(), String> {
        let length = self.name.chars().count();
        if self.name.trim().is_empty()
            || length > MAX_NAME
            || self.name.chars().any(char::is_control)
        {
            return Err(format!(
                "The theme needs a name of up to {MAX_NAME} characters."
            ));
        }
        let own = self.colors.iter().all(|(token, color)| {
            let fill = FILLS.contains(&token.as_str());
            (fill || TOKENS.contains(&token.as_str())) && is_color(color, fill)
        });
        if !own || !is_color(&self.canvas, false) || !is_color(&self.accent, false) {
            return Err("Asc cannot read the colors of this theme.".into());
        }
        if let Some(css) = &self.css {
            if css.encode_utf16().count() > MAX_CSS {
                return Err("The custom CSS is too long.".into());
            }
            if loads(css) {
                return Err("The custom CSS can load something from outside the theme.".into());
            }
        }
        Ok(())
    }
}

impl Library {
    fn active(&self) -> Option<&Saved> {
        self.themes
            .iter()
            .find(|saved| Some(saved.id) == self.active)
    }

    /// Saves a new theme, or a change of the one with this ID, and shows it.
    fn save(&mut self, id: Option<Uuid>, theme: Theme) -> Result<(), String> {
        theme.check()?;
        let id = match id {
            Some(id) => {
                let old = self.themes.iter_mut().find(|saved| saved.id == id);
                old.ok_or("This theme is no longer here.")?.theme = theme;
                id
            }
            None if self.themes.len() >= MAX_THEMES => {
                return Err(format!(
                    "Asc keeps up to {MAX_THEMES} own themes. Delete one first."
                ));
            }
            None => {
                let id = Uuid::new_v4();
                self.themes.push(Saved { id, theme });
                id
            }
        };
        self.active = Some(id);
        Ok(())
    }

    fn choose(&mut self, id: Option<Uuid>) -> Result<(), String> {
        if id.is_some_and(|id| self.themes.iter().all(|saved| saved.id != id)) {
            return Err("This theme is no longer here.".into());
        }
        self.active = id;
        Ok(())
    }

    fn delete(&mut self, id: Uuid) {
        self.themes.retain(|saved| saved.id != id);
        self.active = self.active.filter(|active| *active != id);
    }
}

pub struct Themes {
    root: PathBuf,
    library: Mutex<Library>,
}

impl Themes {
    pub fn load(root: PathBuf) -> Self {
        let read = fs::read(root.join(FILE));
        let mut library: Library = match &read {
            Ok(bytes) => serde_json::from_slice(bytes).unwrap_or_default(),
            Err(_) => Library::default(),
        };
        let found = library.themes.len();
        library.themes.retain(|saved| saved.theme.check().is_ok());
        library.active = library.active().map(|saved| saved.id);
        // The next save must not replace the only copy of what Asc could not read.
        if read.is_ok_and(|bytes| {
            library.themes.len() < found || serde_json::from_slice::<Library>(&bytes).is_err()
        }) {
            let copy = root.join(format!("themes-damaged-{}.json", store::now()));
            match fs::copy(root.join(FILE), &copy) {
                Ok(_) => eprintln!("Asc could not read every theme. See {}", copy.display()),
                Err(error) => eprintln!("Asc could not read every theme: {error}"),
            }
        }
        Self {
            root,
            library: Mutex::new(library),
        }
    }

    fn view<T>(&self, read: impl FnOnce(&Library) -> T) -> Result<T, String> {
        self.library
            .lock()
            .map(|library| read(&library))
            .map_err(|error| error.to_string())
    }

    /// Gives the library before and after the change.
    fn update(
        &self,
        change: impl FnOnce(&mut Library) -> Result<(), String>,
    ) -> Result<(Library, Library), String> {
        let mut current = self.library.lock().map_err(|error| error.to_string())?;
        let before = current.clone();
        let mut next = before.clone();
        change(&mut next)?;
        if next != before {
            let bytes = serde_json::to_vec(&next).map_err(|error| error.to_string())?;
            let mut file =
                tempfile::NamedTempFile::new_in(&self.root).map_err(|error| error.to_string())?;
            file.write_all(&bytes)
                .and_then(|()| file.as_file().sync_all())
                .map_err(|error| error.to_string())?;
            file.persist(self.root.join(FILE))
                .map_err(|error| error.to_string())?;
            *current = next.clone();
        }
        Ok((before, next))
    }
}

/// The custom theme in use, if there is one.
pub fn active(app: &AppHandle) -> Option<Saved> {
    app.state::<Themes>()
        .view(|library| library.active().cloned())
        .ok()?
}

/// Runs in a new window before its page, like `synced::first_look`.
pub fn first_look(app: &AppHandle) -> String {
    look(active(app).as_ref())
}

fn look(theme: Option<&Saved>) -> String {
    match theme.and_then(|theme| serde_json::to_string(theme).ok()) {
        // As JSON, the text is also a valid string of JavaScript.
        Some(text) => format!(
            "localStorage.setItem(\"customTheme\", {});",
            serde_json::Value::from(text)
        ),
        None => "localStorage.removeItem(\"customTheme\");".into(),
    }
}

/// The main window has this color until its page is there.
pub fn window_color(app: &AppHandle) -> Color {
    let part = |color: &str, at: usize| u8::from_str_radix(color.get(at..at + 2)?, 16).ok();
    active(app)
        .and_then(|Saved { theme, .. }| {
            let part = |at| part(&theme.canvas, at);
            Some(Color(part(1)?, part(3)?, part(5)?, 255))
        })
        .unwrap_or(Color(6, 6, 7, 255))
}

fn update(
    app: &AppHandle,
    change: impl FnOnce(&mut Library) -> Result<(), String>,
) -> Result<Library, String> {
    let (before, after) = app.state::<Themes>().update(change)?;
    if before.active() != after.active() {
        let _ = app.emit("asc:custom-theme", after.active());
    }
    // An icon that the user chose stays while the theme keeps its scene.
    let scene = |library: &Library| library.active().map(|saved| (saved.id, saved.theme.scene));
    if scene(&before) != scene(&after) {
        if let Err(error) = app_icon::follow_theme(app) {
            eprintln!("The app icon does not match the theme: {error}");
        }
    }
    Ok(after)
}

/// The way back from a theme that hides the app. It is in the menu of the Asc icon, which no
/// theme can change.
pub fn use_dark(app: &AppHandle) -> Result<(), String> {
    update(app, |library| library.choose(None))?;
    let dark = [("theme".to_owned(), "dark".into())].into();
    synced::save(app, dark, false).map(|_| ())
}

#[tauri::command(async)]
pub fn custom_themes(window: WebviewWindow) -> Result<Library, String> {
    require_chat(&window)?;
    window.state::<Themes>().view(Library::clone)
}

#[tauri::command(async)]
pub fn save_custom_theme(
    window: WebviewWindow,
    id: Option<Uuid>,
    theme: Theme,
) -> Result<Library, String> {
    require_chat(&window)?;
    update(window.app_handle(), |library| library.save(id, theme))
}

/// Without an ID, the built-in theme shows again.
#[tauri::command(async)]
pub fn use_custom_theme(window: WebviewWindow, id: Option<Uuid>) -> Result<Library, String> {
    require_chat(&window)?;
    update(window.app_handle(), |library| library.choose(id))
}

#[tauri::command(async)]
pub fn delete_custom_theme(window: WebviewWindow, id: Uuid) -> Result<Library, String> {
    require_chat(&window)?;
    update(window.app_handle(), |library| {
        library.delete(id);
        Ok(())
    })
}

fn file_name(name: &str) -> String {
    let words = name.split(|char: char| !char.is_alphanumeric());
    let words: Vec<_> = words.filter(|word| !word.is_empty()).collect();
    match words.join("-").to_lowercase() {
        name if name.is_empty() => "theme".into(),
        name => name,
    }
}

fn export(theme: &Theme, folder: &std::path::Path) -> Result<PathBuf, String> {
    #[derive(Serialize)]
    struct File<'a> {
        version: u8,
        #[serde(flatten)]
        theme: &'a Theme,
    }
    let text = serde_json::to_string_pretty(&File { version: 1, theme })
        .map_err(|error| error.to_string())?;
    let name = file_name(&theme.name);
    for copy in 1..100 {
        let number = if copy == 1 {
            String::new()
        } else {
            format!("-{copy}")
        };
        let path = folder.join(format!("{name}{number}.asc-theme.json"));
        match fs::File::create_new(&path) {
            Ok(mut file) => {
                return file
                    .write_all(text.as_bytes())
                    .map(|()| path)
                    .map_err(|error| error.to_string())
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("The Downloads folder already has too many copies of this theme.".into())
}

/// Saves the theme as a file in the Downloads folder and shows it there. Gives the file name.
#[tauri::command(async)]
pub fn export_custom_theme(window: WebviewWindow, id: Uuid) -> Result<String, String> {
    require_chat(&window)?;
    let theme = window
        .state::<Themes>()
        .view(|library| library.themes.iter().find(|saved| saved.id == id).cloned())?
        .ok_or("This theme is no longer here.")?
        .theme;
    let folder = window
        .path()
        .download_dir()
        .map_err(|error| error.to_string())?;
    let path = export(&theme, &folder)?;
    if let Err(error) = tauri_plugin_opener::reveal_item_in_dir(&path) {
        eprintln!("Could not show the exported theme: {error}");
    }
    Ok(path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    /// `apps/website/tests/custom-themes.test.ts` checks the page with the same list.
    fn cases() -> Value {
        serde_json::from_str(include_str!("../tests/themes.json")).unwrap()
    }

    fn strings(value: &Value) -> Vec<&str> {
        let list = value.as_array().unwrap().iter();
        list.map(|item| item.as_str().unwrap()).collect()
    }

    fn theme(change: Value) -> Theme {
        let mut theme = json!({
            "name": "Nightfall", "appearance": "dark", "canvas": "#1a1b26", "accent": "#7aa2f7",
        });
        let fields = change.as_object().unwrap().clone();
        theme.as_object_mut().unwrap().extend(fields);
        serde_json::from_value(theme).unwrap()
    }

    #[test]
    fn has_the_same_colors_as_the_page() {
        let cases = cases();
        assert_eq!(strings(&cases["tokens"]), TOKENS);
        assert_eq!(strings(&cases["fills"]), FILLS);
    }

    #[test]
    fn refuses_css_that_loads_something() {
        let cases = cases();
        for css in strings(&cases["safeCss"]) {
            assert_eq!(theme(json!({ "css": css })).check(), Ok(()), "{css}");
        }
        for css in strings(&cases["unsafeCss"]) {
            assert!(theme(json!({ "css": css })).check().is_err(), "{css}");
        }
        let long = " ".repeat(MAX_CSS + 1);
        assert!(theme(json!({ "css": long })).check().is_err());
    }

    #[test]
    fn checks_every_color_and_the_name() {
        let good =
            json!({"colors": {"panel": "#20222e", "border": "#FFFFFF17"}, "scene": "aurora"});
        assert_eq!(theme(good).check(), Ok(()));
        let cases = cases();
        for color in strings(&cases["badColors"]) {
            for change in [
                json!({ "canvas": color }),
                json!({ "accent": color }),
                json!({ "colors": { "border": color } }),
            ] {
                assert!(theme(change).check().is_err(), "{color}");
            }
        }
        for change in [
            json!({"colors": {"panel": "#20222e80"}}),
            json!({"colors": {"shadow": "#20222e"}}),
            json!({"name": " "}),
            json!({"name": "a\nb"}),
            json!({"name": "a".repeat(49)}),
        ] {
            assert!(theme(change).check().is_err());
        }
        let strange = json!({"name": "a", "appearance": "dark", "canvas": "#000000", "accent": "#ffffff", "scene": "moon"});
        assert!(serde_json::from_value::<Theme>(strange).is_err());
    }

    #[test]
    fn keeps_the_themes_and_the_choice_after_a_restart() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().to_path_buf();
        let themes = Themes::load(root.clone());
        assert_eq!(themes.view(Library::clone).unwrap(), Library::default());
        themes
            .update(|library| library.save(None, theme(json!({}))))
            .unwrap();
        let (_, saved) = themes
            .update(|library| library.save(None, theme(json!({"name": "Dawn"}))))
            .unwrap();
        assert_eq!(saved.active().unwrap().theme.name, "Dawn");
        assert_eq!(Themes::load(root).view(Library::clone).unwrap(), saved);
    }

    #[test]
    fn a_change_keeps_the_id_and_a_deleted_theme_is_no_longer_in_use() {
        let mut library = Library::default();
        library.save(None, theme(json!({}))).unwrap();
        let id = library.active;
        library.save(id, theme(json!({"name": "Dusk"}))).unwrap();
        assert_eq!(library.themes.len(), 1);
        assert_eq!(library.active, id);
        assert!(library.choose(Some(Uuid::new_v4())).is_err());
        library.choose(None).unwrap();
        assert!(library.active().is_none());
        library.choose(id).unwrap();
        library.delete(id.unwrap());
        assert_eq!(library, Library::default());
        assert!(library.save(id, theme(json!({}))).is_err());
        for _ in 0..MAX_THEMES {
            library.save(None, theme(json!({}))).unwrap();
        }
        assert!(library.save(None, theme(json!({}))).is_err());
    }

    #[test]
    fn a_file_changed_by_hand_cannot_bring_in_what_asc_refuses() {
        for text in [
            "{\"themes\": [".to_owned(),
            json!({"active": Uuid::nil(), "themes": [{
                "id": Uuid::nil(), "name": "a", "appearance": "dark", "canvas": "#000000", "accent": "#ffffff",
                "css": "@import 'https://example.com/a.css';",
            }]})
            .to_string(),
        ] {
            let directory = tempfile::tempdir().unwrap();
            let root = directory.path().to_path_buf();
            fs::write(root.join(FILE), &text).unwrap();
            let library = Themes::load(root.clone()).view(Library::clone).unwrap();
            assert_eq!(library, Library::default());
            let kept = fs::read_dir(root).unwrap().any(|file| {
                let file = file.unwrap();
                file.file_name().to_string_lossy().starts_with("themes-damaged-")
                    && fs::read_to_string(file.path()).unwrap() == text
            });
            assert!(kept);
        }
    }

    #[test]
    fn a_new_window_gets_the_theme_as_text() {
        let id = Uuid::nil();
        let theme = theme(json!({"name": "\"); alert(1); (\"", "css": "a { content: '\\\\'; }"}));
        let saved = Saved { id, theme };
        let script = look(Some(&saved));
        let text = script
            .strip_prefix("localStorage.setItem(\"customTheme\", ")
            .and_then(|script| script.strip_suffix(");"))
            .unwrap();
        let text: String = serde_json::from_str(text).unwrap();
        assert_eq!(serde_json::from_str::<Saved>(&text).unwrap(), saved);
        assert!(look(None).contains("removeItem"));
    }

    #[test]
    fn an_exported_theme_reads_like_the_documentation() {
        let directory = tempfile::tempdir().unwrap();
        let theme = theme(json!({"name": "Zorza: Północ / 2", "scene": "aurora"}));
        let path = export(&theme, directory.path()).unwrap();
        assert!(path.ends_with("zorza-północ-2.asc-theme.json"));
        let file: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            file,
            json!({"version": 1, "name": "Zorza: Północ / 2", "appearance": "dark", "canvas": "#1a1b26", "accent": "#7aa2f7", "scene": "aurora"})
        );
        let again = export(&theme, directory.path()).unwrap();
        assert!(again.ends_with("zorza-północ-2-2.asc-theme.json"));
        assert_eq!(file_name("***"), "theme");
    }
}
