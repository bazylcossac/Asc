//! The chat that floats over other apps, next to the captured region.

use crate::{
    custom_themes, dictation, escape,
    glass::{self, Glass},
    store::{NextCapture, Store},
    synced::{self, Place},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, Monitor, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use uuid::Uuid;

/// The first card. The next ones are `overlay-2`, `overlay-3` and so on.
pub const LABEL: &str = "overlay";
const GAP: f64 = 4.;
/// A place this close to an edge of the screen is at the edge.
const SNAP: f64 = 10.;
/// How far a card moves away from another one in the same place.
const STEP: f64 = 28.;
/// The size of the empty card. The page reports the real size before the window appears.
const WIDTH: f64 = 468.;
const HEIGHT: f64 = 190.;
/// Room for the shadow around the card, as part of the window. The page reports a larger one
/// for the glass.
pub const MARGIN: f64 = 14.;
/// A card with a new screenshot and its questions, without the margin. The user chooses the
/// place of a card with this size.
pub const CARD: (f64, f64) = (440., 300.);
/// A reply needs about this much height, so a card prefers a gap with this much room.
const REPLY_HEIGHT: f64 = 420.;

/// Screen coordinates in the unit the platform uses for windows, which is points on macOS
/// and pixels elsewhere.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Area {
    /// How far a point is from this area. Zero inside.
    fn distance(&self, (x, y): (f64, f64)) -> f64 {
        let x = x - x.clamp(self.x, self.right());
        let y = y - y.clamp(self.y, self.bottom());
        x.hypot(y)
    }
    fn right(&self) -> f64 {
        self.x + self.width
    }
    fn bottom(&self) -> f64 {
        self.y + self.height
    }
    fn meets(&self, other: &Area) -> bool {
        self.x < other.right()
            && other.x < self.right()
            && self.y < other.bottom()
            && other.y < self.bottom()
    }
    /// How much of the other area this one covers.
    fn overlap(&self, other: &Area) -> f64 {
        let across = self.right().min(other.right()) - self.x.max(other.x);
        let down = self.bottom().min(other.bottom()) - self.y.max(other.y);
        across.max(0.) * down.max(0.)
    }
    fn contains(&self, other: &Area) -> bool {
        self.x <= other.x
            && self.y <= other.y
            && self.right() >= other.right()
            && self.bottom() >= other.bottom()
    }
}

const fn pixels_per_unit(scale: f64) -> f64 {
    if cfg!(target_os = "macos") {
        scale
    } else {
        1.
    }
}

fn units(
    position: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
    scale: f64,
) -> Area {
    let unit = pixels_per_unit(scale);
    Area {
        x: f64::from(position.x) / unit,
        y: f64::from(position.y) / unit,
        width: f64::from(size.width) / unit,
        height: f64::from(size.height) / unit,
    }
}

fn work_area(monitor: &Monitor) -> Area {
    let area = monitor.work_area();
    units(area.position, area.size, monitor.scale_factor())
}

/// A monitor, with and without the menu bar and the Dock or the taskbar.
#[derive(Clone, Copy, Debug)]
pub struct Room {
    whole: Area,
    free: Area,
}

impl Room {
    fn on(monitor: &Monitor) -> Self {
        let scale = monitor.scale_factor();
        Self {
            whole: units(*monitor.position(), *monitor.size(), scale),
            free: work_area(monitor),
        }
    }

    /// Where a card may be that the user put here. It covers the menu bar or the Dock only
    /// when the user put it over them.
    fn with(&self, card: Area) -> Area {
        let x = self.free.x.min(card.x).max(self.whole.x);
        let y = self.free.y.min(card.y).max(self.whole.y);
        let right = self.free.right().max(card.right()).min(self.whole.right());
        let bottom = self
            .free
            .bottom()
            .max(card.bottom())
            .min(self.whole.bottom());
        Area {
            x,
            y,
            width: right - x,
            height: bottom - y,
        }
    }
}

/// The monitors in the order that a chosen place counts them: the main one, then from left
/// to right.
fn monitors(app: &AppHandle) -> Vec<Monitor> {
    let main = app.primary_monitor().ok().flatten();
    let main = main.map(|monitor| *monitor.position());
    let mut all = app.available_monitors().unwrap_or_default();
    all.sort_by_key(|monitor| {
        let position = monitor.position();
        (Some(*position) != main, position.x, position.y)
    });
    all
}

/// One monitor for the picture in the settings.
#[derive(Serialize)]
pub struct Screen {
    frame: Area,
    /// Without the menu bar and the Dock or the taskbar.
    area: Area,
    /// The size of a new chat here, without the room for its shadow.
    card: (f64, f64),
}

pub fn screens(app: &AppHandle) -> Vec<Screen> {
    let screen = |monitor: &Monitor| Screen {
        frame: Room::on(monitor).whole,
        area: work_area(monitor),
        card: {
            let unit = unit_on(monitor);
            (CARD.0 * unit, CARD.1 * unit)
        },
    };
    monitors(app).iter().map(screen).collect()
}

/// How many units one point of the page takes on this monitor.
pub fn unit_on(monitor: &Monitor) -> f64 {
    monitor.scale_factor() / pixels_per_unit(monitor.scale_factor())
}

/// The captured region that a card stands next to.
#[derive(Clone, Copy)]
struct Beside {
    region: Area,
    /// The free space of its monitor.
    area: Area,
    unit: f64,
    /// The card gets its place when it shows, because only then its real size is known.
    next: Next,
}

#[derive(Clone, Copy, PartialEq)]
enum Next {
    /// A new card always takes the best place.
    Place,
    /// A card that was open moves only when it covers the region.
    Check,
    Stay,
}

#[derive(Clone, Copy, Default)]
struct Spot {
    area: Area,
    /// Where the card belongs. It moves up from here only while it is too tall to fit.
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    /// Where the card is now. Another position means that the user dragged it.
    shown: (f64, f64),
    /// The part of the window around the card that only has its shadow.
    margin: f64,
    /// The user chose where the card is, so it may touch the edges of the screen.
    edges: bool,
    /// The share of the free space on the left and above, until the card shows with its real size.
    share: Option<(f64, f64)>,
    /// The corner that the card got before its real size was known. A next card in the same
    /// place compares its own with this one.
    aimed: Option<(f64, f64)>,
    /// Which of the user's places this card took. It is free again once the card moves away.
    place: Option<usize>,
    /// Set until the user drags the card.
    beside: Option<Beside>,
    /// The card is above the region, so it grows away from it.
    up: bool,
}

impl Spot {
    fn new(area: Area, (x, y): (f64, f64), (width, height): (f64, f64), margin: f64) -> Self {
        Self {
            area,
            x,
            y,
            width,
            height,
            shown: (x, y),
            margin,
            edges: false,
            share: None,
            aimed: None,
            place: None,
            beside: None,
            up: false,
        }
    }

    /// The place that the user chose on this screen, which can be over the menu bar too.
    fn chosen(place: Place, room: Room, unit: f64) -> Self {
        let (width, height) = (CARD.0 * unit, CARD.1 * unit);
        let margin = MARGIN * unit;
        let whole = room.whole;
        let x = whole.x + place.x * (whole.width - width).max(0.);
        let y = whole.y + place.y * (whole.height - height).max(0.);
        let area = room.with(Area {
            x,
            y,
            width,
            height,
        });
        let (x, y) = (x - margin, y - margin);
        let size = (width + 2. * margin, height + 2. * margin);
        Self {
            edges: true,
            share: Some((place.x, place.y)),
            ..Self::new(area, (x, y), size, margin)
        }
    }

    /// The left top corner of the card itself.
    fn corner(&self) -> (f64, f64) {
        (self.shown.0 + self.margin, self.shown.1 + self.margin)
    }

    /// The card itself, without the room for its shadow.
    fn card(&self) -> Area {
        Area {
            x: self.corner().0,
            y: self.corner().1,
            width: self.width - 2. * self.margin,
            height: self.height - 2. * self.margin,
        }
    }

    fn reserved(&self) -> (f64, f64) {
        self.aimed.unwrap_or_else(|| self.corner())
    }

    /// A side of the region with room for a window of this size. Only when no side has it, the
    /// card covers a part of the region, from the corner where that part is the smallest.
    fn beside(beside: Beside, (width, height): (f64, f64), margin: f64) -> Self {
        let Beside {
            region, area, unit, ..
        } = beside;
        let top = region.y.min(area.bottom() - height).max(area.y);
        let start = region.x.min(area.right() - width).max(area.x);
        let below = area.bottom() - region.bottom() - GAP;
        let above = region.y - GAP - area.y;
        let reply = height.max(REPLY_HEIGHT * unit);
        let mut up = false;
        let (x, y) = if region.right() + GAP + width <= area.right() {
            (region.right() + GAP, top)
        } else if region.x - GAP - width >= area.x {
            (region.x - GAP - width, top)
        } else if below >= reply || (below >= height && below >= above) {
            (start, region.bottom() + GAP)
        } else if above >= height {
            up = true;
            (start, region.y - GAP - height)
        } else {
            let (left, right) = (area.x, area.right() - width);
            let (top, bottom) = (area.y, area.bottom() - height);
            let middle = (region.x + region.width / 2., region.y + region.height / 2.);
            // The corner farthest from the region is first, and wins when all cover the same.
            let xs = if middle.0 > area.x + area.width / 2. {
                [left, right]
            } else {
                [right, left]
            };
            let ys = if middle.1 > area.y + area.height / 2. {
                [top, bottom]
            } else {
                [bottom, top]
            };
            let covered = |(x, y): &(f64, f64)| {
                let window = Area {
                    x: *x,
                    y: *y,
                    width,
                    height,
                };
                window.overlap(&region)
            };
            [(0, 0), (1, 0), (0, 1), (1, 1)]
                .map(|(x, y)| (xs[x], ys[y]))
                .into_iter()
                .min_by(|one, other| covered(one).total_cmp(&covered(other)))
                .unwrap_or((right, bottom))
        };
        Self {
            beside: Some(beside),
            up,
            ..Self::new(area, (x, y), (width, height), margin)
        }
    }

    fn covers_region(&self) -> bool {
        self.beside
            .is_some_and(|beside| self.card().meets(&beside.region))
    }

    /// The card is about to show with its real size. `others` are the corners of the cards.
    fn arrive(&mut self, others: &[(f64, f64)], step: f64) {
        let Some(mut beside) = self.beside else {
            return;
        };
        let next = std::mem::replace(&mut beside.next, Next::Stay);
        self.beside = Some(beside);
        if next == Next::Place || (next == Next::Check && self.covers_region()) {
            let size = (self.width, self.height);
            *self = Self::beside(beside, size, self.margin).apart_from(others, step);
        }
    }

    /// Keeps the title bar of another card in sight. Cards step right and down while they fit,
    /// and in another direction when that covers the region. `others` are the corners of the
    /// cards.
    fn apart_from(self, others: &[(f64, f64)], step: f64) -> Self {
        let room = step * others.len() as f64;
        let sign = |end: f64, limit: f64| if end + room > limit { -step } else { step };
        let right = sign(self.x + self.width, self.area.right());
        let down = sign(self.y + self.height, self.area.bottom());
        let first = self.stepped((right, down), others, step);
        if !first.covers_region() {
            return first;
        }
        [
            (-right, down),
            (right, -down),
            (-right, -down),
            (0., down),
            (0., -down),
            (right, 0.),
            (-right, 0.),
        ]
        .map(|by| self.stepped(by, others, step))
        .into_iter()
        .find(|spot| !spot.covers_region() && spot.area.contains(&spot.card()))
        .unwrap_or(first)
    }

    fn stepped(mut self, (right, down): (f64, f64), others: &[(f64, f64)], step: f64) -> Self {
        // Each card can be in the way once.
        for _ in others {
            let covers = |(x, y): &(f64, f64)| {
                (x - self.x - self.margin).abs() < step && (y - self.y - self.margin).abs() < step
            };
            if others.iter().any(covers) {
                self.x += right;
                self.y += down;
            }
        }
        self.shown = (self.x, self.y);
        self.aimed = self.share.map(|_| self.corner());
        self
    }

    /// A card that is already open stays, unless the new region is under it.
    fn clear_of(&self, region: &Area, area: &Area) -> bool {
        self.area.meets(area) && !self.card().meets(region)
    }

    /// Fits a new size on the screen. The right edge stays, so the button under the cursor
    /// that folds the card also unfolds it. Before a card shows in a chosen place, it keeps
    /// its share of the free space instead.
    fn fit(&mut self, width: f64, height: f64, margin: f64) -> (f64, f64) {
        // The card itself does not move when its shadow needs more room.
        let more = margin - self.margin;
        self.margin = margin;
        self.x -= more;
        self.y -= more;
        self.shown = (self.shown.0 - more, self.shown.1 - more);
        self.width += 2. * more;
        self.height += 2. * more;
        if let Some((left, above)) = self.share {
            self.x += left * (self.width - width);
            self.y += above * (self.height - height);
        } else if (width - self.width).abs() > 0.01 {
            let right_of = |beside: &Beside| self.corner().0 >= beside.region.right();
            let region = self.beside.filter(right_of);
            self.x = self.shown.0 + self.width - width;
            self.y = self.shown.1;
            // A card that gets wider, as after a zoom, does not grow over the region.
            if let Some(Beside { region, .. }) = region {
                self.x = self.x.max(region.right() + GAP);
            }
        }
        if self.up {
            self.y += self.height - height;
        }
        self.width = width;
        self.height = height;
        let over = if self.edges { margin } else { 0. };
        self.shown = (
            self.x
                .min(self.area.right() + over - width)
                .max(self.area.x - over),
            self.y
                .min(self.area.bottom() + over - height)
                .max(self.area.y - over),
        );
        self.shown
    }

    fn follow(&mut self, position: (f64, f64), room: Option<Room>) {
        let moved = |from: f64, to: f64| (from - to).abs() > 2.;
        if moved(self.shown.0, position.0) || moved(self.shown.1, position.1) {
            (self.x, self.y) = position;
            self.shown = position;
            if let Some(room) = room {
                self.area = room.with(self.card());
            }
            self.place = None;
            self.beside = None;
            self.up = false;
            self.share = None;
            self.aimed = None;
            self.edges = true;
        }
    }
}

#[derive(Default)]
struct Card {
    spot: Spot,
    /// Set when the page should show itself without a capture.
    requested: bool,
    /// Only a small bar is on the screen.
    folded: bool,
    /// The threads last asked from here. Their questions belong here too.
    threads: HashSet<Uuid>,
    /// Grows with each use, so the largest number is the card used last.
    used: u64,
    /// The new thread that the desktop window opened this card for.
    start: Option<Value>,
}

#[derive(Default)]
pub struct Overlay {
    cards: Mutex<HashMap<String, Card>>,
    /// What the desktop window should show next.
    handoff: Mutex<Option<Value>>,
}

impl Overlay {
    fn card<T>(&self, label: &str, use_card: impl FnOnce(&mut Card) -> T) -> Option<T> {
        let mut cards = self.cards.lock().ok()?;
        Some(use_card(cards.entry(label.to_owned()).or_default()))
    }

    /// Remembers where the thread was asked last. The desktop window needs no entry.
    pub fn own(&self, label: &str, thread: Uuid) {
        if let Ok(mut cards) = self.cards.lock() {
            for card in cards.values_mut() {
                card.threads.remove(&thread);
            }
            if is_card(label) {
                let card = cards.entry(label.to_owned()).or_default();
                card.threads.insert(thread);
            }
        }
    }

    pub fn owner(&self, thread: Uuid) -> Option<String> {
        let cards = self.cards.lock().ok()?;
        let (label, _) = cards
            .iter()
            .find(|(_, card)| card.threads.contains(&thread))?;
        Some(label.clone())
    }

    /// Remembers that the user works in this card now.
    pub fn touch(&self, label: &str) {
        if let Ok(mut cards) = self.cards.lock() {
            let last = cards.values().map(|card| card.used).max().unwrap_or(0);
            cards.entry(label.to_owned()).or_default().used = last + 1;
        }
    }
}

pub fn is_card(label: &str) -> bool {
    label
        .strip_prefix(LABEL)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('-'))
}

/// The cards on the screen. The one used last is at the end.
pub fn open_cards(app: &AppHandle) -> Vec<WebviewWindow> {
    let mut cards: Vec<_> = app
        .webview_windows()
        .into_values()
        .filter(|window| is_card(window.label()) && window.is_visible().unwrap_or(false))
        .collect();
    let state = app.state::<Overlay>();
    cards.sort_by_key(|window| state.card(window.label(), |card| card.used));
    cards
}

pub fn is_folded(app: &AppHandle, label: &str) -> bool {
    let state = app.state::<Overlay>();
    state.card(label, |card| card.folded).unwrap_or(false)
}

/// The first card that is not on the screen. Closed cards stay loaded and serve again.
fn free_label(open: &[String]) -> String {
    let mut label = LABEL.to_owned();
    let mut number = 1;
    while open.contains(&label) {
        number += 1;
        label = format!("{LABEL}-{number}");
    }
    label
}

/// The card for a new capture. The user chooses what happens when one is already open.
pub fn target(app: &AppHandle) -> String {
    let mut open: Vec<_> = open_cards(app)
        .iter()
        .map(|window| window.label().to_owned())
        .collect();
    let next = app
        .state::<Store>()
        .settings()
        .map(|settings| {
            settings
                .synced
                .next_capture()
                .unwrap_or(settings.next_capture)
        })
        .unwrap_or_default();
    match next {
        NextCapture::Add => open.pop().unwrap_or_else(|| LABEL.into()),
        NextCapture::Window => free_label(&open),
    }
}

/// Lets a window appear on every desktop and over an app or a game in full screen.
pub fn float(window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        let target = window.clone();
        let _ = window.run_on_main_thread(move || {
            if let Ok(pointer) = target.ns_window() {
                // SAFETY: Tauri returns its live NSWindow and this runs on the main thread.
                panel::convert(unsafe { &*pointer.cast() });
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = window.set_visible_on_all_workspaces(true);
}

/// Closes a window that `float` changed.
pub fn close(window: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        let target = window.clone();
        window.run_on_main_thread(move || {
            if let Ok(pointer) = target.ns_window() {
                // SAFETY: Tauri returns its live NSWindow and this runs on the main thread.
                panel::restore(unsafe { &*pointer.cast() });
            }
        })?;
    }
    window.destroy()
}

/// A panel takes the keyboard while the user's app stays active, like Spotlight. A normal
/// window would activate Asc, and macOS would raise the desktop window with it.
#[cfg(target_os = "macos")]
pub mod panel {
    use objc2::{
        define_class, msg_send, rc::Retained, runtime::AnyClass, runtime::AnyObject,
        runtime::NSObjectProtocol, sel, ClassType, MainThreadMarker, MainThreadOnly,
    };
    use objc2_app_kit::{
        NSBackingStoreType, NSColor, NSPanel, NSWindow, NSWindowCollectionBehavior as Behavior,
        NSWindowStyleMask,
    };
    use objc2_foundation::NSRect;
    use std::sync::OnceLock;

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGShieldingWindowLevel() -> i32;
    }

    define_class!(
        // SAFETY: NSPanel has no subclassing requirements and this class has no state.
        #[unsafe(super(NSPanel))]
        #[thread_kind = MainThreadOnly]
        #[name = "AscOverlayPanel"]
        struct OverlayPanel;

        impl OverlayPanel {
            // A window without a title bar refuses the keyboard by default.
            #[unsafe(method(canBecomeKeyWindow))]
            fn can_become_key_window(&self) -> bool {
                true
            }
        }
    );

    /// The class of Tauri's windows.
    static BEFORE: OnceLock<&'static AnyClass> = OnceLock::new();

    /// Tauri cannot create a panel, so its window changes class. Call on the main thread.
    pub fn convert(window: &NSWindow) {
        // Tauri keeps its own data after the fields of NSWindow, so a panel must not be larger.
        if OverlayPanel::class().instance_size() == NSWindow::class().instance_size() {
            let object: &AnyObject = window.as_ref();
            // SAFETY: NSPanel is an NSWindow with the same layout, checked above.
            let before = unsafe { AnyObject::set_class(object, OverlayPanel::class()) };
            if before != OverlayPanel::class() {
                BEFORE.get_or_init(|| before);
            }
            window.setStyleMask(window.styleMask() | NSWindowStyleMask::NonactivatingPanel);
            window.setHidesOnDeactivate(false);
            // AppKit tells the window server about this style only when it creates a panel.
            // Without this call a click on the card activates Asc and a game loses focus.
            if window.respondsToSelector(sel!(_setPreventsActivation:)) {
                // SAFETY: The window has this method, which takes a BOOL and returns nothing.
                unsafe { msg_send![window, _setPreventsActivation: true] }
            }
        }
        raise(window);
    }

    /// Undoes `convert`. A window has to close as the class that opened it, or AppKit throws
    /// an exception that ends Asc. Call on the main thread.
    pub fn restore(window: &NSWindow) {
        let object: &AnyObject = window.as_ref();
        if let Some(before) = BEFORE
            .get()
            .filter(|_| object.class() == OverlayPanel::class())
        {
            window.setStyleMask(window.styleMask() & !NSWindowStyleMask::NonactivatingPanel);
            // SAFETY: Tauri made its window with this class.
            unsafe { AnyObject::set_class(object, before) };
        }
    }

    /// A transparent panel without a page.
    pub fn create(main: MainThreadMarker, frame: NSRect) -> Retained<NSPanel> {
        let style = NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel;
        // SAFETY: Calls the designated initializer of the panel.
        let window: Retained<OverlayPanel> = unsafe {
            msg_send![OverlayPanel::alloc(main), initWithContentRect: frame, styleMask: style, backing: NSBackingStoreType::Buffered, defer: false]
        };
        window.setOpaque(false);
        window.setBackgroundColor(Some(&NSColor::clearColor()));
        window.setHasShadow(false);
        window.setHidesOnDeactivate(false);
        // A window ignores clicks on its transparent parts until this is set.
        window.setIgnoresMouseEvents(false);
        raise(&window);
        window.into_super()
    }

    fn raise(window: &NSWindow) {
        // Tauri's own level is below the Dock. Games in full screen go up to the shielding
        // level, and the cursor is two levels above it.
        // SAFETY: The function takes no arguments and returns a constant.
        window.setLevel(unsafe { CGShieldingWindowLevel() } as isize + 1);
        let behavior = window.collectionBehavior() & !Behavior::FullScreenPrimary;
        window.setCollectionBehavior(
            behavior | Behavior::CanJoinAllSpaces | Behavior::FullScreenAuxiliary,
        );
    }
}

/// Loads the page in the background, so it is ready when the user finishes selecting.
pub fn prepare(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    if let Some(window) = app.get_webview_window(label) {
        return Ok(window);
    }
    let settings = app.state::<Store>().settings()?;
    let built = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .initialization_script(synced::first_look(&settings))
        .initialization_script(custom_themes::first_look(app))
        .title("Asc")
        .inner_size(WIDTH, HEIGHT)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .maximizable(false)
        .visible(false)
        // Loading a page that wants focus would activate Asc.
        .focused(false)
        .build();
    match built {
        Ok(window) => {
            float(&window);
            Ok(window)
        }
        // Another capture can create the window at the same moment.
        Err(error) => app.get_webview_window(label).ok_or(error.to_string()),
    }
}

/// The whole monitor, or a part of it given as ratios.
#[cfg(not(target_os = "macos"))]
pub fn part_of(monitor: &Monitor, [left, top, right, bottom]: [f64; 4]) -> Area {
    let screen = units(*monitor.position(), *monitor.size(), monitor.scale_factor());
    Area {
        x: screen.x + left * screen.width,
        y: screen.y + top * screen.height,
        width: (right - left) * screen.width,
        height: (bottom - top) * screen.height,
    }
}

pub fn move_to(window: &WebviewWindow, (x, y): (f64, f64)) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    let position = tauri::LogicalPosition::new(x, y);
    #[cfg(not(target_os = "macos"))]
    let position = tauri::PhysicalPosition::new(x as i32, y as i32);
    window.set_position(position)
}

/// Where the window is now, and its monitor.
pub fn position(window: &WebviewWindow) -> tauri::Result<((f64, f64), Option<Room>)> {
    let unit = pixels_per_unit(window.scale_factor()?);
    let position = window.outer_position()?;
    let room = window.current_monitor()?.map(|monitor| Room::on(&monitor));
    let position = (f64::from(position.x) / unit, f64::from(position.y) / unit);
    Ok((position, room))
}

/// The first of the user's places that no other card has taken. When all are taken, the next
/// card lies a step away from the one in the last place.
fn next_place(places: &[Place], taken: &[Option<usize>]) -> Option<(Option<usize>, Place)> {
    let mut free = places.iter().copied().enumerate();
    free.find(|(index, _)| !taken.contains(&Some(*index)))
        .map(|(index, place)| (Some(index), place))
        .or_else(|| places.last().map(|place| (None, *place)))
}

/// Where a window with the size of a new card goes to show this place.
pub fn corner_of(app: &AppHandle, place: Place) -> Option<(f64, f64)> {
    let screens = monitors(app);
    let screen = screens.get(place.screen).or(screens.first())?;
    Some(Spot::chosen(place, Room::on(screen), unit_on(screen)).shown)
}

/// The place that a card with its left top corner here has on the screen.
fn place_on(screen: usize, area: Area, (x, y): (f64, f64), unit: f64) -> Place {
    let share = |start: f64, space: f64| {
        // Nobody can hit an edge exactly.
        if start < SNAP * unit {
            0.
        } else if start > space - SNAP * unit {
            1.
        } else {
            (start / space * 1e4).round() / 1e4
        }
    };
    Place {
        screen,
        x: share(x - area.x, area.width - CARD.0 * unit),
        y: share(y - area.y, area.height - CARD.1 * unit),
    }
}

/// The left top corner of a window with this size in the middle of the screen.
pub fn middle(monitor: &Monitor, (width, height): (f64, f64)) -> (f64, f64) {
    let area = work_area(monitor);
    let unit = unit_on(monitor);
    (
        area.x + (area.width - width * unit) / 2.,
        area.y + (area.height - height * unit) / 2.,
    )
}

/// The place under a window that `corner_of` positioned and the user moved.
pub fn place_of(app: &AppHandle, window: &WebviewWindow) -> Option<Place> {
    let ((x, y), _) = position(window).ok()?;
    let size = window.outer_size().ok()?;
    let unit = pixels_per_unit(window.scale_factor().ok()?);
    let middle = (
        x + f64::from(size.width) / unit / 2.,
        y + f64::from(size.height) / unit / 2.,
    );
    let screens = monitors(app);
    let (index, screen) = screens.iter().enumerate().min_by(|(_, one), (_, other)| {
        let distance = |monitor: &Monitor| Room::on(monitor).whole.distance(middle);
        distance(one).total_cmp(&distance(other))
    })?;
    let unit = unit_on(screen);
    let corner = (x + MARGIN * unit, y + MARGIN * unit);
    Some(place_on(index, Room::on(screen).whole, corner, unit))
}

/// Where a new place starts on a screen: at this share of the space without the menu bar.
pub fn start_on(app: &AppHandle, screen: usize, (left, above): (f64, f64)) -> Place {
    let screens = monitors(app);
    let Some(monitor) = screens.get(screen).or(screens.first()) else {
        return Place {
            screen: 0,
            x: left,
            y: above,
        };
    };
    let (room, unit) = (Room::on(monitor), unit_on(monitor));
    let corner = (
        room.free.x + left * (room.free.width - CARD.0 * unit).max(0.),
        room.free.y + above * (room.free.height - CARD.1 * unit).max(0.),
    );
    place_on(screen, room.whole, corner, unit)
}

/// The other cards on the screen.
fn other_spots(app: &AppHandle, label: &str) -> Vec<Spot> {
    let state = app.state::<Overlay>();
    open_cards(app)
        .iter()
        .filter(|window| window.label() != label)
        .filter_map(|window| state.card(window.label(), |card| card.spot))
        .collect()
}

/// Reserves a place that the user chose, or else the one next to `region`. A card that is
/// already `open` stays if it can.
pub fn aim(app: &AppHandle, label: &str, monitor: &Monitor, region: Option<Area>, open: bool) {
    let area = work_area(monitor);
    let state = app.state::<Overlay>();
    let places = app
        .state::<Store>()
        .settings()
        .map(|settings| settings.synced.places())
        .unwrap_or_default();
    let others = other_spots(app, label);
    let taken: Vec<_> = others.iter().map(|spot| spot.place).collect();
    let (mut spot, unit) = if let Some((index, place)) = next_place(&places, &taken) {
        // A screen that is not connected leaves the one with the region.
        let screens = monitors(app);
        let screen = screens.get(place.screen).unwrap_or(monitor);
        let mut spot = Spot::chosen(place, Room::on(screen), unit_on(screen));
        spot.place = index;
        (spot, unit_on(screen))
    } else {
        let unit = unit_on(monitor);
        let spot = if let Some(region) = region {
            let beside = Beside {
                region,
                area,
                unit,
                next: Next::Place,
            };
            Spot::beside(beside, (WIDTH * unit, HEIGHT * unit), MARGIN * unit)
        } else {
            // Without a region the card opens in the corner next to the menu bar.
            let size = (WIDTH * unit, HEIGHT * unit);
            Spot::new(area, (area.right() - size.0, area.y), size, MARGIN * unit)
        };
        (spot, unit)
    };
    let others: Vec<_> = others.iter().map(Spot::reserved).collect();
    spot = spot.apart_from(&others, STEP * unit);
    // The user can have dragged the card since its last change of size.
    let now = app
        .get_webview_window(label)
        .filter(|_| open)
        .and_then(|window| position(&window).ok());
    let stays = state.card(label, |card| {
        if let Some((position, room)) = now {
            card.spot.follow(position, room);
        }
        // With places of their own, cards do not step aside for a region.
        let stays = open
            && (!places.is_empty()
                || region.is_some_and(|region| card.spot.clear_of(&region, &area)));
        if !stays {
            card.spot = spot;
        } else if let Some(beside) = spot.beside {
            // The new screenshot makes the card larger.
            card.spot.beside = Some(Beside {
                next: Next::Check,
                ..beside
            });
        }
        stays
    });
    if stays == Some(true) {
        return;
    }
    // Otherwise the old position would look like a place the user chose.
    if let Some(window) = app.get_webview_window(label) {
        let _ = move_to(&window, spot.shown);
    }
}

/// Places the card near the menu bar when there is no region to put it next to.
pub fn aim_corner(app: &AppHandle, label: &str) {
    if let Some((_, monitor)) = pointer(app) {
        aim(app, label, &monitor, None, false);
    }
}

/// The cursor in window coordinates and the monitor under it.
pub fn pointer(app: &AppHandle) -> Option<((f64, f64), Monitor)> {
    let point = app.cursor_position().ok()?;
    let primary = app.primary_monitor().ok().flatten()?;
    // macOS scales the position by the primary monitor but looks monitors up in points.
    let unit = pixels_per_unit(primary.scale_factor());
    let (x, y) = (point.x / unit, point.y / unit);
    let monitor = app.monitor_from_point(x, y).ok().flatten();
    Some(((x, y), monitor.unwrap_or(primary)))
}

/// Asks the page to show itself. It appears once its content and size are ready.
pub fn request(app: &AppHandle, label: &str) -> Result<(), String> {
    app.state::<Overlay>()
        .card(label, |card| card.requested = true);
    prepare(app, label)?;
    app.emit_to(label, "asc:capture-ready", ())
        .map_err(|error| error.to_string())
}

/// Opens the chat without a capture.
pub fn open(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = open_cards(app).pop() {
        return request(app, window.label());
    }
    aim_corner(app, LABEL);
    request(app, LABEL)
}

pub fn show(window: &WebviewWindow) -> tauri::Result<()> {
    window.show()?;
    // Showing the panel already gives it the keyboard. Tauri's focus call would activate Asc.
    #[cfg(not(target_os = "macos"))]
    window.set_focus()?;
    Ok(())
}

fn require_card(window: &WebviewWindow) -> Result<(), String> {
    if is_card(window.label()) {
        Ok(())
    } else {
        Err("This window cannot do that.".into())
    }
}

/// Sizes the window to its content and keeps it on the screen.
#[tauri::command]
pub fn fit_overlay(
    window: WebviewWindow,
    width: f64,
    height: f64,
    margin: f64,
    reveal: bool,
    folded: bool,
    glass: Option<Glass>,
) -> Result<(), String> {
    require_card(&window)?;
    if ![width, height]
        .iter()
        .all(|side| (20. ..=4000.).contains(side))
        || !(0. ..=400.).contains(&margin)
    {
        return Err("Invalid window size.".into());
    }
    let fit = || -> tauri::Result<()> {
        let scale = window.scale_factor()?;
        let moved = if window.is_visible()? {
            Some(position(&window)?)
        } else {
            None
        };
        let unit = scale / pixels_per_unit(scale);
        let state = window.state::<Overlay>();
        let others: Vec<_> = if reveal {
            let spots = other_spots(window.app_handle(), window.label());
            spots.iter().map(Spot::reserved).collect()
        } else {
            Vec::new()
        };
        let place = state.card(window.label(), |card| {
            if let Some((position, room)) = moved {
                card.spot.follow(position, room);
            }
            card.spot.fit(width * unit, height * unit, margin * unit);
            if reveal {
                card.spot.arrive(&others, STEP * unit);
                card.spot.share = None;
            }
            card.spot.shown
        });
        let Some((x, y)) = place else {
            return Ok(());
        };
        window.set_size(LogicalSize::new(width, height))?;
        glass::apply(&window, glass.unwrap_or_default());
        move_to(&window, (x, y))
    };
    fit().map_err(|error| error.to_string())?;
    if reveal {
        window.state::<Overlay>().touch(window.label());
        show(&window).map_err(|error| error.to_string())?;
    }
    let before = window.state::<Overlay>().card(window.label(), |card| {
        std::mem::replace(&mut card.folded, folded)
    });
    if reveal || before != Some(folded) {
        escape::sync(window.app_handle());
    }
    Ok(())
}

#[tauri::command]
pub fn overlay_requested(window: WebviewWindow) -> bool {
    is_card(window.label())
        && window
            .state::<Overlay>()
            .card(window.label(), |card| std::mem::take(&mut card.requested))
            .unwrap_or(false)
}

/// Hides a card. Its page stays loaded, so it must stop listening and reading aloud.
pub fn put_away(app: &AppHandle, label: &str) -> Result<(), String> {
    dictation::leave(app, label);
    let _ = app.emit_to(label, "asc:hidden", label);
    if let Some(window) = app.get_webview_window(label) {
        window.hide().map_err(|error| error.to_string())?;
    }
    escape::sync(app);
    Ok(())
}

#[tauri::command]
pub fn hide_overlay(window: WebviewWindow) -> Result<(), String> {
    require_card(&window)?;
    put_away(window.app_handle(), window.label())
}

/// The card after this one, or before it. The order does not depend on which was used last.
fn neighbor(mut open: Vec<String>, label: &str, back: bool) -> Option<String> {
    open.sort_by_key(|label| (label.len(), label.clone()));
    let place = open.iter().position(|other| other == label)?;
    let step = if back { open.len() - 1 } else { 1 };
    let next = open.swap_remove((place + step) % open.len());
    (next != label).then_some(next)
}

/// Gives the keyboard to another card on the screen.
#[tauri::command]
pub fn switch_card(window: WebviewWindow, back: bool) -> Result<(), String> {
    require_card(&window)?;
    let app = window.app_handle();
    let open = open_cards(app)
        .iter()
        .map(|window| window.label().to_owned())
        .collect();
    let next = neighbor(open, window.label(), back);
    match next.and_then(|label| app.get_webview_window(&label)) {
        Some(next) => show(&next).map_err(|error| error.to_string()),
        None => Ok(()),
    }
}

/// Tells the cards which one has the keyboard and how many are on the screen.
pub fn focused(app: &AppHandle, label: &str) {
    app.state::<Overlay>().touch(label);
    let _ = app.emit("asc:card-focused", (label, open_cards(app).len()));
}

/// Continues a thread, a draft or a settings page in the desktop window.
// Asynchronous, because Windows cannot create a window inside a synchronous command.
#[tauri::command]
pub async fn open_in_app(window: WebviewWindow, handoff: Value) -> Result<(), String> {
    require_card(&window)?;
    let app = window.app_handle();
    *app.state::<Overlay>()
        .handoff
        .lock()
        .map_err(|error| error.to_string())? = Some(handoff);
    put_away(app, window.label())?;
    super::open_chat(app).map_err(|error| error.to_string())?;
    app.emit_to("main", "asc:handoff", ())
        .map_err(|error| error.to_string())
}

/// Opens a free card next to the desktop window for a new thread in the same folder.
// Asynchronous for the same reason.
#[tauri::command]
pub async fn open_beside(window: WebviewWindow, start: Value) -> Result<(), String> {
    if window.label() != "main" {
        return Err("This window cannot do that.".into());
    }
    let app = window.app_handle();
    let open: Vec<_> = open_cards(app)
        .iter()
        .map(|window| window.label().to_owned())
        .collect();
    let label = free_label(&open);
    app.state::<Overlay>()
        .card(&label, |card| card.start = Some(start));
    match window.current_monitor().ok().flatten() {
        Some(monitor) => {
            let scale = monitor.scale_factor();
            let place = window
                .outer_position()
                .and_then(|corner| Ok(units(corner, window.outer_size()?, scale)));
            aim(app, &label, &monitor, place.ok(), false);
        }
        None => aim_corner(app, &label),
    }
    request(app, &label)
}

/// What this window should show: a thread from a card, or the start of a new one.
#[tauri::command]
pub fn take_handoff(window: WebviewWindow) -> Option<Value> {
    let state = window.state::<Overlay>();
    match window.label() {
        "main" => state.handoff.lock().ok()?.take(),
        label if is_card(label) => state.card(label, |card| card.start.take())?,
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Area = Area {
        x: 0.,
        y: 25.,
        width: 1440.,
        height: 875.,
    };

    /// With a menu bar of 25 at the top, and a Dock of 60 at the bottom.
    const ROOM: Room = Room {
        whole: Area {
            x: 0.,
            y: 0.,
            width: 1440.,
            height: 960.,
        },
        free: SCREEN,
    };
    /// Without a menu bar.
    const BARE: Room = Room {
        whole: SCREEN,
        free: SCREEN,
    };

    fn beside(x: f64, y: f64, width: f64, height: f64) -> Spot {
        let region = Area {
            x,
            y,
            width,
            height,
        };
        Spot::beside(near(region), (WIDTH, HEIGHT), MARGIN)
    }

    fn near(region: Area) -> Beside {
        Beside {
            region,
            area: SCREEN,
            unit: 1.,
            next: Next::Place,
        }
    }

    #[test]
    fn the_card_opens_next_to_the_region_without_covering_it() {
        let spot = beside(100., 200., 500., 300.);
        assert_eq!((spot.x, spot.y), (604., 200.));
        let spot = beside(900., 200., 500., 300.);
        assert_eq!((spot.x, spot.y), (900. - GAP - WIDTH, 200.));
        let spot = beside(20., 60., 1400., 200.);
        assert_eq!((spot.x, spot.y), (20., 264.));
        // Nothing fits next to a full screen, so the card takes a corner.
        let spot = beside(0., 0., 1440., 900.);
        assert_eq!((spot.x, spot.y), (1440. - WIDTH, 900. - HEIGHT));
    }

    /// On a Full HD screen with a taskbar.
    #[test]
    fn a_card_covers_the_region_only_when_no_side_has_room() {
        let area = Area {
            x: 0.,
            y: 0.,
            width: 1920.,
            height: 1032.,
        };
        for zoom in [0.5, 1., 1.25, 1.5, 2.] {
            let (width, height) = (WIDTH * zoom, 330. * zoom);
            let margin = MARGIN * zoom;
            for size in [(40., 40.), (300., 200.), (900., 500.), (1700., 300.)] {
                for (left, above) in (0..=10).flat_map(|x| (0..=10).map(move |y| (x, y))) {
                    let region = Area {
                        x: f64::from(left) / 10. * (area.width - size.0),
                        y: f64::from(above) / 10. * (area.height - size.1),
                        width: size.0,
                        height: size.1,
                    };
                    let beside = Beside {
                        area,
                        ..near(region)
                    };
                    // The place before the real size is known, and then the one on the screen.
                    let mut spot = Spot::beside(beside, (WIDTH, HEIGHT), MARGIN);
                    spot.fit(width, height, margin);
                    spot.arrive(&[], STEP);
                    let across = area.width - region.right();
                    let down = area.height - region.bottom();
                    let room =
                        across.max(region.x) >= width + GAP || down.max(region.y) >= height + GAP;
                    assert!(area.contains(&spot.card()));
                    assert!(!room || !spot.covers_region(), "{zoom} {region:?}");
                }
            }
        }
    }

    #[test]
    fn a_card_next_to_the_region_does_not_grow_over_it() {
        // To the right of it, folding keeps the right edge and a zoom moves it.
        let mut spot = beside(100., 200., 200., 100.);
        spot.arrive(&[], STEP);
        let right = spot.x + WIDTH;
        assert_eq!(spot.fit(200., 56., MARGIN).0 + 200., right);
        assert_eq!(spot.fit(WIDTH, 400., MARGIN).0, 304.);
        assert_eq!(spot.fit(700., 600., MARGIN).0, 304.);
        // Above it, a reply grows up.
        let mut spot = beside(20., 600., 1400., 280.);
        spot.arrive(&[], STEP);
        assert_eq!(spot.y + HEIGHT, 596.);
        assert_eq!(spot.fit(WIDTH, 500., MARGIN).1 + 500., 596.);
        assert!(!spot.covers_region());
        // Dragged by the user, it is like any other card.
        spot.follow((300., 300.), None);
        assert_eq!(spot.fit(WIDTH, 550., MARGIN), (300., 300.));
    }

    #[test]
    fn an_open_card_moves_only_when_it_would_cover_the_new_region() {
        let mut open = beside(100., 200., 200., 100.);
        let check = |x, y| Beside {
            next: Next::Check,
            ..near(Area {
                x,
                y,
                width: 200.,
                height: 100.,
            })
        };
        open.beside = Some(check(1000., 600.));
        let before = open.shown;
        open.fit(WIDTH, 300., MARGIN);
        open.arrive(&[], STEP);
        assert_eq!(open.shown, before);
        // With one more screenshot it reaches the region below it.
        open.beside = Some(check(400., 480.));
        open.fit(WIDTH, 400., MARGIN);
        assert!(open.covers_region());
        open.arrive(&[], STEP);
        assert!(!open.covers_region());
    }

    #[test]
    fn a_step_away_from_another_card_does_not_cover_the_region() {
        // The card is on the left, so a step to the right would.
        let first = beside(900., 200., 500., 300.);
        let next = beside(900., 200., 500., 300.).apart_from(&[first.corner()], STEP);
        assert!(!next.covers_region());
        assert_eq!(next.shown, (first.x - STEP, first.y + STEP));
    }

    #[test]
    fn another_card_does_not_cover_the_first_one() {
        let first = beside(100., 200., 500., 300.);
        let second = beside(100., 200., 500., 300.).apart_from(&[first.corner()], STEP);
        assert_eq!(second.shown, (604. + STEP, 200. + STEP));
        let third =
            beside(100., 200., 500., 300.).apart_from(&[second.corner(), first.corner()], STEP);
        assert_eq!(third.shown, (604. + 2. * STEP, 200. + 2. * STEP));
        // A corner of the screen leaves room only on the other side.
        let corner = beside(0., 0., 1440., 900.);
        let next = corner.apart_from(&[corner.corner()], STEP);
        assert_eq!(next.shown, (corner.x - STEP, corner.y - STEP));
        let far = beside(900., 200., 500., 300.).apart_from(&[first.corner()], STEP);
        assert_eq!(far.x, 900. - GAP - WIDTH);
    }

    #[test]
    fn a_card_opens_exactly_where_the_user_put_it() {
        let place = |x, y| Place { screen: 0, x, y };
        // The corners of the card itself after it shows, with the shadow of the glass or without.
        let shown = |place, margin: f64, (width, height): (f64, f64)| {
            let mut spot = Spot::chosen(place, BARE, 1.);
            spot.fit(width + 2. * margin, height + 2. * margin, margin);
            let (x, y) = spot.corner();
            (x, y, x + width, y + height)
        };
        for margin in [MARGIN, 26.] {
            assert_eq!(shown(place(0., 0.), margin, CARD), (0., 25., 440., 325.));
            assert_eq!(
                shown(place(1., 1.), margin, CARD),
                (1000., 600., 1440., 900.)
            );
            assert_eq!(
                shown(place(0.5, 0.2), margin, CARD),
                (500., 140., 940., 440.)
            );
            // A smaller card, or one with a larger font, still stands at the same edges.
            let (_, _, right, bottom) = shown(place(1., 1.), margin, (440., 135.));
            assert_eq!((right, bottom), (1440., 900.));
            assert_eq!(shown(place(1., 0.), margin, (528., 360.)).2, 1440.);
            assert_eq!(shown(place(0., 0.), margin, (528., 360.)).0, 0.);
        }
        let small = Area {
            width: 400.,
            height: 100.,
            ..SCREEN
        };
        assert_eq!(
            Spot::chosen(
                place(1., 1.),
                Room {
                    whole: small,
                    free: small
                },
                1.
            )
            .corner(),
            (0., 25.)
        );
    }

    #[test]
    fn a_card_covers_the_menu_bar_and_the_dock_only_where_the_user_put_it() {
        let reply = |x, y| {
            let mut spot = Spot::chosen(Place { screen: 0, x, y }, ROOM, 1.);
            let opened = spot.corner().1;
            spot.share = None;
            spot.fit(WIDTH, 728., MARGIN);
            (opened, spot.corner().1, spot.corner().1 + 700.)
        };
        assert_eq!(reply(1., 0.), (0., 0., 700.));
        assert_eq!(reply(1., 1.), (660., 260., 960.));
        // A reply grows only to the Dock.
        assert_eq!(reply(0., 0.5), (330., 200., 900.));
        // The same for a card that the user drags over the menu bar.
        let mut spot = beside(100., 200., 500., 300.);
        spot.follow((800., 5. - MARGIN), Some(ROOM));
        spot.fit(WIDTH, 728., MARGIN);
        assert_eq!(spot.corner(), (800. + MARGIN, 5.));
    }

    #[test]
    fn cards_in_one_place_are_a_step_apart_whatever_their_size() {
        let place = Place {
            screen: 0,
            x: 0.3,
            y: 1.,
        };
        let mut open: Vec<Spot> = Vec::new();
        for _ in 0..3 {
            let others: Vec<_> = open.iter().map(Spot::reserved).collect();
            let mut spot = Spot::chosen(place, ROOM, 1.).apart_from(&others, STEP);
            spot.fit(492., 271., 26.);
            spot.share = None;
            open.push(spot);
        }
        let above = |index: usize| open[index].corner().1;
        assert_eq!((above(0), above(1), above(2)), (741., 713., 685.));
        assert_eq!(open[1].corner().0 - open[0].corner().0, STEP);
    }

    #[test]
    fn a_reply_at_the_bottom_grows_up() {
        let place = Place {
            screen: 0,
            x: 0.5,
            y: 1.,
        };
        let mut spot = Spot::chosen(place, BARE, 1.);
        spot.fit(WIDTH, 328., MARGIN);
        spot.share = None;
        spot.fit(WIDTH, 628., MARGIN);
        assert_eq!(spot.corner(), (500., 300.));
    }

    #[test]
    fn the_place_of_a_moved_card_is_the_same_on_the_way_back() {
        for unit in [1., 1.5] {
            for (x, y) in [(0., 0.), (1., 1.), (0.25, 0.6)] {
                let place = Place { screen: 2, x, y };
                let corner = Spot::chosen(place, BARE, unit).corner();
                assert_eq!(place_on(2, SCREEN, corner, unit), place);
            }
        }
        // Close to an edge or over it counts as the edge.
        let place = place_on(0, SCREEN, (6., 700.), 1.);
        assert_eq!((place.x, place.y), (0., 1.));
        assert_eq!(SCREEN.distance((100., 100.)), 0.);
        assert_eq!(SCREEN.distance((1443., 904.)), 5.);
    }

    #[test]
    fn each_new_card_takes_the_next_free_place() {
        let places = [0., 0.5, 1.].map(|x| Place {
            screen: 0,
            x,
            y: 0.,
        });
        let next = |taken: &[Option<usize>]| next_place(&places, taken).unwrap();
        assert_eq!(next(&[]).0, Some(0));
        assert_eq!(next(&[Some(0), None]).0, Some(1));
        assert_eq!(next(&[Some(1), Some(2)]).0, Some(0));
        assert_eq!(next(&[Some(1), Some(2), Some(0)]), (None, places[2]));
        assert_eq!(next_place(&[], &[]), None);
        // A card that the user dragged away leaves its place.
        let mut spot = Spot::chosen(places[0], BARE, 1.);
        spot.place = Some(0);
        spot.fit(200., 56., MARGIN);
        assert_eq!(spot.place, Some(0));
        spot.follow((300., 80.), None);
        assert_eq!(spot.place, None);
    }

    #[test]
    fn a_new_window_takes_the_first_free_card() {
        let open = |labels: &[&str]| labels.iter().map(|label| (*label).to_owned()).collect();
        let free = |labels: &[&str]| free_label(&open(labels) as &Vec<String>);
        assert_eq!(free(&[]), "overlay");
        assert_eq!(free(&["overlay"]), "overlay-2");
        assert_eq!(free(&["overlay-2"]), "overlay");
        assert_eq!(free(&["overlay-2", "overlay"]), "overlay-3");
        assert!(is_card("overlay") && is_card("overlay-12"));
        assert!(!is_card("main") && !is_card("overlays") && !is_card("selection"));
    }

    #[test]
    fn switching_goes_around_the_open_cards_in_a_fixed_order() {
        let open = ["overlay-10", "overlay-2", "overlay"].map(String::from);
        let next = |label: &str, back| neighbor(open.to_vec(), label, back).unwrap();
        assert_eq!(next("overlay", false), "overlay-2");
        assert_eq!(next("overlay-2", false), "overlay-10");
        assert_eq!(next("overlay-10", false), "overlay");
        assert_eq!(next("overlay", true), "overlay-10");
        assert_eq!(next("overlay-10", true), "overlay-2");
        assert_eq!(neighbor(vec!["overlay".into()], "overlay", false), None);
        assert_eq!(neighbor(vec![], "overlay", false), None);
    }

    #[test]
    fn a_thread_belongs_to_the_card_that_asked_last() {
        let state = Overlay::default();
        let thread = Uuid::new_v4();
        assert_eq!(state.owner(thread), None);
        state.own("overlay", thread);
        state.own("overlay-2", thread);
        assert_eq!(state.owner(thread).as_deref(), Some("overlay-2"));
        // Another thread can answer in the same card, and the desktop window can take one over.
        state.own("overlay-2", Uuid::new_v4());
        assert_eq!(state.owner(thread).as_deref(), Some("overlay-2"));
        state.own("main", thread);
        assert_eq!(state.owner(thread), None);
    }

    #[test]
    fn a_long_reply_moves_the_card_up_and_a_short_one_brings_it_back() {
        let mut spot = beside(100., 600., 500., 200.);
        assert_eq!(spot.fit(WIDTH, 190., MARGIN).1, 600.);
        assert_eq!(spot.fit(WIDTH, 560., MARGIN).1, 340.);
        assert_eq!(spot.fit(WIDTH, 190., MARGIN).1, 600.);
        assert_eq!(spot.fit(WIDTH, 2000., MARGIN).1, SCREEN.y);
    }

    #[test]
    fn folding_keeps_the_right_edge_and_the_place_the_user_chose() {
        let mut spot = beside(100., 200., 500., 300.);
        spot.fit(WIDTH, 400., MARGIN);
        spot.follow((604.5, 200.), None);
        assert_eq!(spot.x, 604.);
        spot.follow((300., 80.), Some(BARE));
        let (x, y) = spot.fit(200., 56., MARGIN);
        assert_eq!((x + 200., y), (300. + WIDTH, 80.));
        assert_eq!(spot.fit(WIDTH, 400., MARGIN), (300., 80.));
        let region = |x| Area {
            x,
            y: 100.,
            width: 200.,
            height: 90.,
        };
        assert!(spot.clear_of(&region(40.), &SCREEN));
        assert!(!spot.clear_of(&region(400.), &SCREEN));
    }
}
