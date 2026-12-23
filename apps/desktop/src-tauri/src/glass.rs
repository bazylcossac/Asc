//! Liquid Glass of macOS 26 under the transparent page of the overlay.

use serde::Deserialize;
use tauri::WebviewWindow;

/// A rounded part of the page, measured in points from its top left corner.
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Pane {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    radius: f64,
}

/// What the page wants under it. Later panes lie on top of earlier ones.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct Glass {
    panes: Vec<Pane>,
    dark: bool,
    /// Red, green, blue and alpha from 0 to 1.
    tint: [f64; 4],
}

/// Older systems and other platforms keep the solid card.
pub fn supported() -> bool {
    #[cfg(target_os = "macos")]
    return objc2::runtime::AnyClass::get(c"NSGlassEffectView").is_some();
    #[cfg(not(target_os = "macos"))]
    false
}

/// Moves the glass to the given places. Call on the main thread.
#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
pub fn apply(window: &WebviewWindow, glass: Glass) {
    #[cfg(target_os = "macos")]
    if supported() {
        if let Ok(pointer) = window.ns_window() {
            // SAFETY: Tauri returns its live NSWindow.
            native::apply(unsafe { &*pointer.cast() }, &glass);
        }
    }
}

#[cfg(target_os = "macos")]
mod native {
    use super::Glass;
    use objc2::{rc::Retained, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{
        NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua,
        NSAutoresizingMaskOptions, NSColor, NSGlassEffectView, NSView, NSWindow,
        NSWindowOrderingMode,
    };
    use objc2_foundation::{NSPoint, NSRect, NSSize};

    pub fn apply(window: &NSWindow, glass: &Glass) {
        let (Some(main), Some(content)) = (MainThreadMarker::new(), window.contentView()) else {
            return;
        };
        let mut old = Vec::new();
        let mut page = None;
        for view in content.subviews() {
            match view.downcast::<NSGlassEffectView>() {
                Ok(view) => old.push(view),
                Err(view) => page = page.or(Some(view)),
            }
        }
        let Some(page) = page else {
            return;
        };
        for extra in old.drain(glass.panes.len().min(old.len())..) {
            extra.removeFromSuperview();
        }
        let [red, green, blue, alpha] = glass.tint;
        let tint = NSColor::colorWithSRGBRed_green_blue_alpha(red, green, blue, alpha);
        // SAFETY: Both names are constants of AppKit.
        let appearance = NSAppearance::appearanceNamed(unsafe {
            if glass.dark {
                NSAppearanceNameDarkAqua
            } else {
                NSAppearanceNameAqua
            }
        });
        let height = content.bounds().size.height;
        for (index, pane) in glass.panes.iter().enumerate() {
            let bottom = if content.isFlipped() {
                pane.y
            } else {
                height - pane.y - pane.height
            };
            let frame = NSRect::new(
                NSPoint::new(pane.x, bottom),
                NSSize::new(pane.width, pane.height),
            );
            let view: Retained<NSGlassEffectView> = old.get(index).cloned().unwrap_or_else(|| {
                let view = NSGlassEffectView::initWithFrame(NSGlassEffectView::alloc(main), frame);
                // A new window height keeps the distance to the top.
                view.setAutoresizingMask(NSAutoresizingMaskOptions::ViewMinYMargin);
                let page: &NSView = &page;
                content.addSubview_positioned_relativeTo(
                    &view,
                    NSWindowOrderingMode::Below,
                    Some(page),
                );
                view
            });
            view.setFrame(frame);
            view.setCornerRadius(pane.radius);
            view.setTintColor(Some(&tint));
            view.setAppearance(appearance.as_deref());
        }
    }
}
