//! Selection of a screen region on macOS. The system's own tool only draws sharp corners.

use crate::overlay::{panel, Area};
use objc2::{
    define_class, msg_send, rc::Retained, ClassType, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{NSColor, NSCursor, NSEvent, NSPanel, NSResponder, NSScreen, NSView};
use objc2_core_foundation::CGRect;
use objc2_core_graphics::CGMutablePath;
use objc2_foundation::{
    ns_string, NSNumber, NSOperationQueue, NSPoint, NSRect, NSSize, NSString, NSTimer,
};
use objc2_quartz_core::{kCAFillRuleEvenOdd, CALayer, CAShapeLayer, CATransaction};
use std::{
    cell::{Cell, RefCell},
    ffi::{c_char, c_void},
    ptr::{null, NonNull},
};
use tokio::sync::oneshot;

const RADIUS: f64 = 12.;
const LINE: f64 = 2.;
/// A shorter drag is a click, which cancels.
const SMALLEST: f64 = 4.;
const ESCAPE: u16 = 53;
const SPACE: u16 = 49;

/// The region in points from the top left corner of the main screen, or nothing after Esc.
pub type Done = oneshot::Sender<Option<Area>>;

struct Selecting {
    panels: Vec<Retained<NSPanel>>,
    done: Option<Done>,
    cursor: Retained<NSTimer>,
}

thread_local! {
    static SELECTING: RefCell<Option<Selecting>> = const { RefCell::new(None) };
}

/// Covers every screen until the user selects a region. Call on the main thread.
pub fn select(main: MainThreadMarker, done: Done) {
    own_cursor();
    let pointer = NSEvent::mouseLocation();
    let mut panels = Vec::new();
    for screen in NSScreen::screens(main) {
        let frame = screen.frame();
        let window = panel::create(main, frame);
        let view = Surface::new(main, frame.size, screen.backingScaleFactor());
        window.setContentView(Some(&view));
        window.makeFirstResponder(Some(&view));
        // The screen with the pointer gets the keyboard.
        if contains(frame, pointer) {
            panels.push(window);
        } else {
            panels.insert(0, window);
        }
    }
    for window in &panels {
        window.makeKeyAndOrderFront(None);
    }
    NSCursor::crosshairCursor().set();
    SELECTING.set(Some(Selecting {
        panels,
        done: Some(done),
        cursor: keep_cursor(),
    }));
}

/// Another app stays active during the selection, and macOS lets only the active one change
/// the cursor. This private setting lifts that. Without it the cursor stays an arrow.
fn own_cursor() {
    type Connection = extern "C" fn() -> i32;
    type SetProperty = extern "C" fn(i32, i32, *const NSString, *const NSNumber) -> i32;
    extern "C" {
        fn dlsym(library: *mut c_void, name: *const c_char) -> *mut c_void;
    }
    // Searches every loaded library.
    let all = -2_isize as *mut c_void;
    // SAFETY: Both functions keep these signatures since Mac OS X 10.5, and a system without
    // them returns null.
    unsafe {
        let connection = dlsym(all, c"_CGSDefaultConnection".as_ptr());
        let set = dlsym(all, c"CGSSetConnectionProperty".as_ptr());
        if connection.is_null() || set.is_null() {
            return;
        }
        let connection = std::mem::transmute::<*mut c_void, Connection>(connection)();
        let set = std::mem::transmute::<*mut c_void, SetProperty>(set);
        let name = ns_string!("SetsCursorInBackground");
        set(connection, connection, name, &*NSNumber::new_bool(true));
    }
}

/// The app below can put its own cursor back at any moment, so this repeats until the end.
fn keep_cursor() -> Retained<NSTimer> {
    let crosshair = NSCursor::crosshairCursor();
    let failures = Cell::new(0);
    let check = block2::RcBlock::new(move |timer: NonNull<NSTimer>| {
        // SAFETY: Reads the cursor on the screen. The method exists since Mac OS X 10.6.
        let shown: Option<Retained<NSCursor>> =
            unsafe { msg_send![NSCursor::class(), currentSystemCursor] };
        if shown.is_some_and(|shown| shown.hotSpot() == crosshair.hotSpot()) {
            return failures.set(0);
        }
        // AppKit skips a cursor it has already set, so another one has to come first.
        NSCursor::arrowCursor().set();
        crosshair.set();
        failures.set(failures.get() + 1);
        if failures.get() > 20 {
            // SAFETY: The timer calls this block, so it exists.
            unsafe { timer.as_ref() }.invalidate();
        }
    });
    // SAFETY: The block runs on the main thread, where it was created.
    unsafe { NSTimer::scheduledTimerWithTimeInterval_repeats_block(0.05, true, &check) }
}

fn contains(frame: NSRect, point: NSPoint) -> bool {
    (frame.origin.x..frame.origin.x + frame.size.width).contains(&point.x)
        && (frame.origin.y..frame.origin.y + frame.size.height).contains(&point.y)
}

fn finish(region: Option<Area>) {
    let done = SELECTING.with_borrow_mut(|selecting| {
        let selecting = selecting.as_mut()?;
        selecting.cursor.invalidate();
        for window in &selecting.panels {
            window.orderOut(None);
        }
        selecting.done.take()
    });
    let Some(done) = done else {
        return;
    };
    // The screenshot must not show the selection, so the screen has to change first.
    CATransaction::flush();
    NSCursor::arrowCursor().set();
    let _ = done.send(region);
    // One of the windows is still handling this event.
    let release = block2::RcBlock::new(|| {
        SELECTING.with_borrow_mut(|selecting| {
            selecting.take_if(|selecting| selecting.done.is_none());
        });
    });
    // SAFETY: The block captures nothing and runs on the main thread.
    unsafe { NSOperationQueue::mainQueue().addOperationWithBlock(&release) };
}

struct Drawing {
    /// Where the drag started, and where the pointer is.
    drag: Cell<Option<(NSPoint, NSPoint)>>,
    /// Space moves the region instead of resizing it.
    moving: Cell<bool>,
    shade: Retained<CAShapeLayer>,
    line: Retained<CAShapeLayer>,
}

define_class!(
    // SAFETY: NSView allows subclasses, and this one only handles events.
    #[unsafe(super(NSView, NSResponder))]
    #[thread_kind = MainThreadOnly]
    #[name = "AscSelectionView"]
    #[ivars = Drawing]
    struct Surface;

    impl Surface {
        #[unsafe(method(acceptsFirstResponder))]
        fn accepts_first_responder(&self) -> bool {
            true
        }

        // The drag can start on a screen that does not have the keyboard.
        #[unsafe(method(acceptsFirstMouse:))]
        fn accepts_first_mouse(&self, _event: Option<&NSEvent>) -> bool {
            true
        }

        #[unsafe(method(mouseDown:))]
        fn mouse_down(&self, event: &NSEvent) {
            let point = event.locationInWindow();
            self.ivars().drag.set(Some((point, point)));
        }

        #[unsafe(method(mouseDragged:))]
        fn mouse_dragged(&self, event: &NSEvent) {
            self.follow(event.locationInWindow());
        }

        #[unsafe(method(mouseUp:))]
        fn mouse_up(&self, event: &NSEvent) {
            self.follow(event.locationInWindow());
            if let Some(region) = self.region() {
                let large = region.size.width.min(region.size.height) >= SMALLEST;
                finish(large.then(|| self.area(region)).flatten());
            }
        }

        #[unsafe(method(rightMouseDown:))]
        fn right_mouse_down(&self, _event: &NSEvent) {
            finish(None);
        }

        // Other keys do nothing here, and the default is a beep.
        #[unsafe(method(keyDown:))]
        fn key_down(&self, event: &NSEvent) {
            match event.keyCode() {
                ESCAPE => finish(None),
                SPACE => self.ivars().moving.set(true),
                _ => {}
            }
        }

        #[unsafe(method(keyUp:))]
        fn key_up(&self, event: &NSEvent) {
            if event.keyCode() == SPACE {
                self.ivars().moving.set(false);
            }
        }
    }
);

impl Surface {
    fn new(main: MainThreadMarker, size: NSSize, scale: f64) -> Retained<Self> {
        let bounds = NSRect::new(NSPoint::ZERO, size);
        let layer = || {
            let layer = CAShapeLayer::new();
            layer.setFrame(bounds);
            layer.setContentsScale(scale);
            layer
        };
        let this = Self::alloc(main).set_ivars(Drawing {
            drag: Cell::new(None),
            moving: Cell::new(false),
            shade: layer(),
            line: layer(),
        });
        // SAFETY: Calls the designated initializer of NSView.
        let view: Retained<Self> = unsafe { msg_send![super(this), initWithFrame: bounds] };
        let Drawing { shade, line, .. } = view.ivars();
        shade.setFillColor(Some(&NSColor::colorWithWhite_alpha(0., 0.28).CGColor()));
        // SAFETY: The constant belongs to QuartzCore.
        shade.setFillRule(unsafe { kCAFillRuleEvenOdd });
        line.setFillColor(None);
        line.setStrokeColor(Some(&NSColor::colorWithWhite_alpha(1., 0.95).CGColor()));
        line.setLineWidth(LINE);
        let root = CALayer::new();
        root.addSublayer(shade);
        root.addSublayer(line);
        view.setLayer(Some(&root));
        view.setWantsLayer(true);
        view.draw();
        view
    }

    fn follow(&self, point: NSPoint) {
        let Drawing { drag, moving, .. } = self.ivars();
        let Some((mut start, end)) = drag.get() else {
            return;
        };
        if moving.get() {
            start.x += point.x - end.x;
            start.y += point.y - end.y;
        }
        drag.set(Some((start, point)));
        self.draw();
    }

    /// The selected part of this screen, from its bottom left corner.
    fn region(&self) -> Option<NSRect> {
        let (start, end) = self.ivars().drag.get()?;
        let size = self.bounds().size;
        Some(between(start, end, size))
    }

    /// The same region as other windows and `screencapture` measure it.
    fn area(&self, region: NSRect) -> Option<Area> {
        let frame = self.window()?.frame();
        let main = NSScreen::screens(self.mtm()).firstObject()?.frame();
        Some(Area {
            x: frame.origin.x + region.origin.x,
            y: main.size.height - frame.origin.y - region.origin.y - region.size.height,
            width: region.size.width,
            height: region.size.height,
        })
    }

    fn draw(&self) {
        let Drawing { shade, line, .. } = self.ivars();
        let hole = CGMutablePath::new();
        // SAFETY: The paths are valid and a missing transform is allowed.
        unsafe { CGMutablePath::add_rect(Some(&hole), null(), self.bounds()) };
        let edge = self
            .region()
            .filter(|region| region.size.width.min(region.size.height) >= SMALLEST);
        let edge = edge.map(|region| {
            let edge = CGMutablePath::new();
            round(&hole, region, RADIUS);
            // The line lies around the region, so it does not cover what the user selects.
            let gap = LINE / 2.;
            let outer = NSRect::new(
                NSPoint::new(region.origin.x - gap, region.origin.y - gap),
                NSSize::new(region.size.width + LINE, region.size.height + LINE),
            );
            round(&edge, outer, RADIUS + gap);
            edge
        });
        // Layers would otherwise trail behind the pointer.
        CATransaction::begin();
        CATransaction::setDisableActions(true);
        shade.setPath(Some(&hole));
        line.setPath(edge.as_deref().map(|edge| &**edge));
        CATransaction::commit();
    }
}

/// Core Graphics stops the program when a corner is larger than half of a side.
fn round(path: &CGMutablePath, region: CGRect, radius: f64) {
    let limit = region.size.width.min(region.size.height) / 2.;
    let radius = radius.min(limit);
    // SAFETY: The path is valid, the corners fit and a missing transform is allowed.
    unsafe { CGMutablePath::add_rounded_rect(Some(path), null(), region, radius, radius) };
}

/// The region between two points, without the part outside of the screen.
fn between(start: NSPoint, end: NSPoint, size: NSSize) -> NSRect {
    let sides = |start: f64, end: f64, length: f64| {
        let low = start.min(end).clamp(0., length).floor();
        let high = start.max(end).clamp(0., length).ceil();
        (low, high - low)
    };
    let (x, width) = sides(start.x, end.x, size.width);
    let (y, height) = sides(start.y, end.y, size.height);
    NSRect::new(NSPoint::new(x, y), NSSize::new(width, height))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_region_works_in_every_direction_and_stays_on_the_screen() {
        let size = NSSize::new(1000., 600.);
        let region = |start: (f64, f64), end: (f64, f64)| {
            let region = between(
                NSPoint::new(start.0, start.1),
                NSPoint::new(end.0, end.1),
                size,
            );
            let NSRect { origin, size } = region;
            (origin.x, origin.y, size.width, size.height)
        };
        assert_eq!(region((10., 20.), (110., 80.)), (10., 20., 100., 60.));
        assert_eq!(region((110., 80.), (10., 20.)), (10., 20., 100., 60.));
        assert_eq!(
            region((900., 500.), (1200., 700.)),
            (900., 500., 100., 100.)
        );
        assert_eq!(region((5.4, 5.4), (9.2, 9.2)), (5., 5., 5., 5.));
    }
}
