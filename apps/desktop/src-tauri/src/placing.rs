//! Lets the user drag stand-ins of the chats over the real screens to where new chats open.
//!
//! Each stand-in is a window with the size of a new chat, so the system moves it between the
//! monitors. A small bar has the buttons. The desktop window hides until the user is done.

use crate::{
    custom_themes,
    overlay::{self, CARD, MARGIN},
    store::{NextCapture, Store},
    synced::{self, Place},
};
use serde::Serialize;
use serde_json::json;
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

const BAR: &str = "place-bar";
const BAR_SIZE: (f64, f64) = (448., 168.);
const MAX: usize = 5;
/// Where a new place starts. The first free one is used.
const STARTS: [(f64, f64); MAX] = [(1., 0.), (0., 0.), (1., 1.), (0., 1.), (0.5, 0.5)];

#[derive(Clone, Default)]
struct Session {
    /// The windows of the stand-ins, in the order in which new chats use their places.
    cards: Vec<String>,
    /// New screenshots open more chats, so more than one place is of use.
    several: bool,
    /// Closed windows can still hold their label for a moment, so no label is used twice.
    made: usize,
}

#[derive(Default)]
pub struct Placing(Mutex<Option<Session>>);

impl Placing {
    fn session(&self) -> Option<Session> {
        self.0.lock().ok()?.clone()
    }
    fn change<T>(&self, change: impl FnOnce(&mut Session) -> T) -> Option<T> {
        self.0.lock().ok()?.as_mut().map(change)
    }
}

/// What the pages of the stand-ins and the bar show.
#[derive(Clone, Serialize)]
pub struct Shown {
    cards: Vec<String>,
    add: bool,
}

impl From<Session> for Shown {
    fn from(session: Session) -> Self {
        Self {
            add: session.several && session.cards.len() < MAX,
            cards: session.cards,
        }
    }
}

pub fn active(app: &AppHandle) -> bool {
    app.state::<Placing>().session().is_some()
}

fn tell(app: &AppHandle) {
    if let Some(session) = app.state::<Placing>().session() {
        let _ = app.emit("asc:placing", Shown::from(session));
    }
}

fn build(
    app: &AppHandle,
    label: &str,
    (width, height): (f64, f64),
) -> Result<WebviewWindow, String> {
    let settings = app.state::<Store>().settings()?;
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App("placing.html".into()))
        .initialization_script(synced::first_look(&settings))
        .initialization_script(custom_themes::first_look(app))
        .title("Asc")
        .inner_size(width, height)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .maximizable(false)
        // The page shows its window once it is drawn.
        .visible(false)
        .focused(false)
        .build()
        .map_err(|error| error.to_string())?;
    // Like the chats, a stand-in can be over the menu bar and the Dock.
    overlay::float(&window);
    Ok(window)
}

fn open_card(app: &AppHandle, place: Place) -> Result<(), String> {
    let label = app
        .state::<Placing>()
        .change(|session| {
            session.made += 1;
            let label = format!("place-{}", session.made);
            session.cards.push(label.clone());
            label
        })
        .ok_or("The places are not open.")?;
    let size = (CARD.0 + 2. * MARGIN, CARD.1 + 2. * MARGIN);
    let window = build(app, &label, size)?;
    let put = || -> tauri::Result<()> {
        let Some(corner) = overlay::corner_of(app, place) else {
            return Ok(());
        };
        overlay::move_to(&window, corner)?;
        // The other monitor can have another scale.
        window.set_size(LogicalSize::new(size.0, size.1))?;
        overlay::move_to(&window, corner)
    };
    put().map_err(|error| error.to_string())
}

/// The places of the stand-ins as they are now.
fn places(app: &AppHandle, session: &Session) -> Vec<Place> {
    let windows = session.cards.iter();
    windows
        .filter_map(|label| overlay::place_of(app, &app.get_webview_window(label)?))
        .collect()
}

fn free_start(taken: &[Place], start_on: impl Fn(usize, (f64, f64)) -> Place) -> Place {
    let screen = taken.last().map_or(0, |place| place.screen);
    let starts = STARTS.map(|start| start_on(screen, start));
    let free = |Place { x, y, .. }: &Place| {
        !taken.iter().any(|place| {
            place.screen == screen && (place.x - x).abs() < 0.2 && (place.y - y).abs() < 0.2
        })
    };
    starts.into_iter().find(free).unwrap_or(starts[MAX - 1])
}

/// The new places. With one stand-in, the places of further chats stay as they were.
fn result(mut placed: Vec<Place>, before: Vec<Place>, several: bool) -> Vec<Place> {
    if !several {
        placed.extend(before.into_iter().skip(1));
    }
    placed.truncate(MAX);
    placed
}

/// Ends without a change of the settings and brings the desktop window back.
fn close(app: &AppHandle) {
    let session = app
        .state::<Placing>()
        .0
        .lock()
        .ok()
        .and_then(|mut session| session.take());
    let Some(session) = session else {
        return;
    };
    for label in session.cards.iter().map(String::as_str).chain([BAR]) {
        if let Some(window) = app.get_webview_window(label) {
            let _ = overlay::close(&window);
        }
    }
    let _ = super::open_chat(app);
}

/// The system asks to close a stand-in or the bar, for example after a shortcut.
pub fn close_requested(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = overlay::close(&window);
    }
}

/// A stand-in or the bar was closed.
pub fn closed(app: &AppHandle, label: &str) {
    if !label.starts_with("place-") {
        return;
    }
    let left = app.state::<Placing>().change(|session| {
        session.cards.retain(|card| card != label);
        session.cards.len()
    });
    match left {
        None => {}
        Some(0) => close(app),
        Some(_) if label == BAR => close(app),
        Some(_) => tell(app),
    }
}

// Asynchronous, because Windows cannot create a window inside a synchronous command.
#[tauri::command]
pub async fn start_placing(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("This window cannot do that.".into());
    }
    let app = window.app_handle();
    let settings = app.state::<Store>().settings()?;
    let next = settings.synced.next_capture();
    let several = matches!(next.unwrap_or(settings.next_capture), NextCapture::Window);
    {
        let state = app.state::<Placing>();
        let mut session = state.0.lock().map_err(|error| error.to_string())?;
        if session.is_some() {
            return Ok(());
        }
        *session = Some(Session {
            several,
            ..Session::default()
        });
    }
    let mut spots = settings.synced.spots();
    if spots.is_empty() {
        spots.push(overlay::start_on(app, 0, STARTS[0]));
    }
    spots.truncate(if several { MAX } else { 1 });
    let open = || -> Result<(), String> {
        for place in spots {
            open_card(app, place)?;
        }
        let bar = build(app, BAR, BAR_SIZE)?;
        let monitor = window.current_monitor().ok().flatten();
        if let Some(monitor) = monitor {
            let middle = overlay::middle(&monitor, BAR_SIZE);
            overlay::move_to(&bar, middle).map_err(|error| error.to_string())?;
        }
        window.hide().map_err(|error| error.to_string())
    };
    open().inspect_err(|_| close(app))
}

/// The page is drawn, so its window can appear.
#[tauri::command]
pub fn placing_ready(window: WebviewWindow) -> Result<Shown, String> {
    let session = window.state::<Placing>().session();
    let session = session.ok_or("The places are not open.")?;
    overlay::show(&window).map_err(|error| error.to_string())?;
    Ok(session.into())
}

#[tauri::command]
pub async fn add_place(window: WebviewWindow) -> Result<(), String> {
    let app = window.app_handle();
    let session = app.state::<Placing>().session();
    let session = session.ok_or("The places are not open.")?;
    if Shown::from(session.clone()).add {
        let start_on = |screen, start| overlay::start_on(app, screen, start);
        open_card(app, free_start(&places(app, &session), start_on))?;
        tell(app);
    }
    Ok(())
}

/// Closes the stand-in that asks. The last one stays.
#[tauri::command]
pub fn remove_place(window: WebviewWindow) -> Result<(), String> {
    let session = window.state::<Placing>().session().unwrap_or_default();
    if session.cards.len() > 1 && session.cards.iter().any(|card| card == window.label()) {
        overlay::close(&window).map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Moves the stand-in with the keyboard.
#[tauri::command]
pub fn nudge_place(window: WebviewWindow, right: f64, down: f64) -> Result<(), String> {
    let session = window.state::<Placing>().session().unwrap_or_default();
    if !session.cards.iter().any(|card| card == window.label()) {
        return Ok(());
    }
    let nudge = || -> tauri::Result<()> {
        let ((x, y), _) = overlay::position(&window)?;
        let monitor = window.current_monitor()?;
        let unit = monitor.as_ref().map_or(1., overlay::unit_on);
        overlay::move_to(&window, (x + right * unit, y + down * unit))
    };
    nudge().map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn finish_placing(window: WebviewWindow, save: bool) -> Result<(), String> {
    let app = window.app_handle();
    if !window.label().starts_with("place-") {
        return Err("This window cannot do that.".into());
    }
    let Some(session) = app.state::<Placing>().session() else {
        return Ok(());
    };
    if save {
        let before = app.state::<Store>().settings()?.synced.spots();
        let spots = result(places(app, &session), before, session.several);
        if !spots.is_empty() {
            let value = json!({"automatic": false, "spots": spots});
            synced::save(app, [("places".to_owned(), value)].into(), false)?;
        }
    }
    close(app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(screen: usize, x: f64, y: f64) -> Place {
        Place { screen, x, y }
    }

    fn start(taken: &[Place]) -> Place {
        free_start(taken, |screen, (x, y)| place(screen, x, y))
    }

    #[test]
    fn a_new_stand_in_does_not_cover_another_one() {
        assert_eq!(start(&[]), place(0, 1., 0.));
        assert_eq!(start(&[place(0, 0.95, 0.1)]), place(0, 0., 0.));
        // It opens on the screen of the last one.
        let two = [place(0, 0., 0.), place(1, 1., 0.)];
        assert_eq!(start(&two), place(1, 0., 0.));
        let corners = STARTS.map(|(x, y)| place(0, x, y));
        assert_eq!(start(&corners), place(0, 0.5, 0.5));
    }

    #[test]
    fn one_stand_in_changes_only_the_first_place() {
        let before = vec![place(0, 0., 0.), place(0, 1., 1.)];
        let moved = vec![place(0, 0.5, 0.)];
        let kept = result(moved.clone(), before.clone(), false);
        assert_eq!(kept, [moved[0], before[1]]);
        assert_eq!(result(moved.clone(), before, true), moved);
    }

    #[test]
    fn only_several_chats_need_more_places() {
        let add = |count: usize, several| {
            let cards = vec![String::new(); count];
            Shown::from(Session {
                cards,
                several,
                made: count,
            })
            .add
        };
        assert!(add(1, true) && add(4, true));
        assert!(!add(5, true) && !add(1, false));
    }
}
