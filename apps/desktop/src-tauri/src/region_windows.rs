//! Selection of a screen region on Windows. A page would show its own arrow while it loads, so
//! this is a plain window with a crosshair. Until the user drags, only the cursor changes.

use std::{
    cell::Cell,
    ffi::c_void,
    ptr::{null, null_mut},
};
use windows_sys::{
    w,
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        Graphics::Dwm::DwmFlush,
        Graphics::Gdi::{
            BeginPaint, BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject,
            EndPaint, GdiFlush, InvalidateRect, SelectObject, UpdateWindow, BITMAPINFO,
            BITMAPINFOHEADER, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ, PAINTSTRUCT, SRCCOPY,
        },
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            HiDpi::GetDpiForWindow,
            Input::KeyboardAndMouse::{RegisterHotKey, ReleaseCapture, SetCapture, VK_ESCAPE},
            WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetCursorPos,
                GetMessageW, GetWindowLongPtrW, LoadCursorW, PostQuitMessage, RegisterClassW,
                SetCursor, SetCursorPos, SetWindowLongPtrW, ShowWindow, GWLP_USERDATA, IDC_CROSS,
                MA_NOACTIVATE, MSG, SW_SHOWNOACTIVATE, WM_CAPTURECHANGED, WM_DESTROY,
                WM_ERASEBKGND, WM_HOTKEY, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEACTIVATE,
                WM_MOUSEMOVE, WM_PAINT, WM_RBUTTONUP, WNDCLASSW, WS_EX_NOACTIVATE,
                WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
            },
        },
    },
};
use xcap::image::RgbaImage;

/// The same look as on macOS, in pixels at 100% scale.
const RADIUS: f32 = 12.;
const LINE: f32 = 2.;
const SHADE: f32 = 0.28;
/// A shorter drag is a click, which changes nothing.
const SMALLEST: i32 = 4;

/// A part of the screenshot in pixels. The right and bottom edges are outside.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Region {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Region {
    const NONE: Self = Self {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };

    fn between(a: (i32, i32), b: (i32, i32)) -> Option<Self> {
        let region = Self {
            left: a.0.min(b.0),
            top: a.1.min(b.1),
            right: a.0.max(b.0),
            bottom: a.1.max(b.1),
        };
        let smallest = (region.right - region.left).min(region.bottom - region.top);
        (smallest >= SMALLEST).then_some(region)
    }

    fn around(self, other: Self) -> Self {
        Self {
            left: self.left.min(other.left),
            top: self.top.min(other.top),
            right: self.right.max(other.right),
            bottom: self.bottom.max(other.bottom),
        }
    }

    fn grown(self, by: i32, (width, height): (i32, i32)) -> Self {
        Self {
            left: (self.left - by).max(0),
            top: (self.top - by).max(0),
            right: (self.right + by).min(width),
            bottom: (self.bottom + by).min(height),
        }
    }

    /// How much of a pixel the region covers, without and with the line around it. The line lies
    /// outside, so it does not cover what the user selects.
    fn cover(self, (x, y): (i32, i32), scale: f32) -> (f32, f32) {
        let half = |from: i32, to: i32| (to - from) as f32 / 2.;
        let (width, height) = (half(self.left, self.right), half(self.top, self.bottom));
        let radius = (RADIUS * scale).min(width).min(height);
        let across = (x as f32 + 0.5 - self.left as f32 - width).abs() - width + radius;
        let down = (y as f32 + 0.5 - self.top as f32 - height).abs() - height + radius;
        let (outer, inner) = ((across.max(0.), down.max(0.)), across.max(down).min(0.));
        let distance = (outer.0 * outer.0 + outer.1 * outer.1).sqrt() + inner - radius;
        (
            (0.5 - distance).clamp(0., 1.),
            (0.5 - distance + LINE * scale).clamp(0., 1.),
        )
    }

    /// The parts to draw again when another region replaces this one. Farther from the edges
    /// than this, the inside of both looks the same.
    fn changes(self, new: Self, edge: i32, size: (i32, i32)) -> [Self; 4] {
        let all = self.around(new).grown(edge, size);
        let left = (self.left.max(new.left) + edge).min(all.right);
        let top = (self.top.max(new.top) + edge).min(all.bottom);
        let right = (self.right.min(new.right) - edge).max(left);
        let bottom = (self.bottom.min(new.bottom) - edge).max(top);
        [
            Self { bottom: top, ..all },
            Self { top: bottom, ..all },
            Self {
                top,
                bottom,
                right: left,
                ..all
            },
            Self {
                top,
                bottom,
                left: right,
                ..all
            },
        ]
    }
}

/// How far from an edge of the region its line and round corners reach.
fn edge(scale: f32) -> i32 {
    ((RADIUS + LINE) * scale).ceil() as i32 + 1
}

/// The screenshot and its darker copy, as 0x00RRGGBB.
struct Picture {
    bright: Vec<u32>,
    dark: Vec<u32>,
    size: (i32, i32),
}

fn mix(from: u32, to: u32, part: f32) -> u32 {
    [0, 8, 16].into_iter().fold(0, |color, shift| {
        let channel = |color: u32| (color >> shift & 0xFF) as f32;
        let mixed = channel(from) + (channel(to) - channel(from)) * part;
        color | (mixed.round() as u32) << shift
    })
}

impl Picture {
    fn new(image: &RgbaImage) -> Self {
        let bright: Vec<_> = image
            .pixels()
            .map(|pixel| u32::from_be_bytes([0, pixel[0], pixel[1], pixel[2]]))
            .collect();
        let shaded: Vec<_> = (0..=255u8)
            .map(|value| (f32::from(value) * (1. - SHADE)).round() as u32)
            .collect();
        let dark = bright
            .iter()
            .map(|color| {
                let channel = |shift: u32| shaded[(color >> shift & 0xFF) as usize] << shift;
                channel(16) | channel(8) | channel(0)
            })
            .collect();
        Self {
            bright,
            dark,
            size: (image.width() as i32, image.height() as i32),
        }
    }

    /// Draws a part of the screen with the selected region on it.
    fn draw(&self, canvas: &mut [u32], part: Region, region: Option<Region>, scale: f32) {
        if part.left >= part.right {
            return;
        }
        let width = self.size.0 as usize;
        let edge = edge(scale);
        for y in part.top..part.bottom {
            let row = y as usize * width;
            let span = |from: i32, to: i32| {
                let from = from.clamp(part.left, part.right);
                row + from as usize..row + to.clamp(from, part.right) as usize
            };
            let all = span(part.left, part.right);
            let Some(region) = region else {
                canvas[all.clone()].copy_from_slice(&self.bright[all]);
                continue;
            };
            canvas[all.clone()].copy_from_slice(&self.dark[all]);
            let near = region.grown(edge, self.size);
            if y < near.top || y >= near.bottom {
                continue;
            }
            // Between the corners, all pixels of a row are equally far from the edge.
            let (left, right) = (region.left + edge, region.right - edge);
            let (left, right) = if left < right {
                (left, right)
            } else {
                (near.right, near.right)
            };
            let straight = span(left, right);
            let cover = region.cover((left, y), scale);
            if cover.0 >= 1. {
                canvas[straight.clone()].copy_from_slice(&self.bright[straight]);
            } else {
                straight.for_each(|at| canvas[at] = self.pixel(at, cover));
            }
            for at in span(near.left, left).chain(span(right, near.right)) {
                canvas[at] = self.pixel(at, region.cover(((at - row) as i32, y), scale));
            }
        }
    }

    fn pixel(&self, at: usize, (inside, framed): (f32, f32)) -> u32 {
        if inside >= 1. {
            return self.bright[at];
        }
        if framed <= 0. {
            return self.dark[at];
        }
        let line = mix(self.dark[at], 0xFF_FFFF, 0.95);
        mix(self.dark[at], mix(line, self.bright[at], inside), framed)
    }
}

struct View {
    picture: Picture,
    /// The pixels of `memory`, which the window shows.
    canvas: *mut u32,
    memory: HDC,
    scale: Cell<f32>,
    start: Cell<Option<(i32, i32)>>,
    region: Cell<Option<Region>>,
    chosen: Cell<Option<Region>>,
}

impl View {
    fn show(&self, window: HWND, region: Option<Region>) {
        let old = self.region.replace(region);
        if old == region {
            return;
        }
        let scale = self.scale.get();
        let parts = match (old, region) {
            (Some(old), Some(new)) => old.changes(new, edge(scale), self.picture.size),
            // The rest of the screen gets darker or brighter.
            _ => [self.whole(), Region::NONE, Region::NONE, Region::NONE],
        };
        // SAFETY: The canvas has this many pixels and lives as long as the view. Nothing else
        // reads or writes it now, because GDI finished and this thread does all the drawing.
        let canvas = unsafe {
            GdiFlush();
            std::slice::from_raw_parts_mut(self.canvas, self.picture.bright.len())
        };
        for part in parts {
            self.picture.draw(canvas, part, region, scale);
            let part = RECT {
                left: part.left,
                top: part.top,
                right: part.right,
                bottom: part.bottom,
            };
            // SAFETY: The window is alive while it receives messages.
            unsafe { InvalidateRect(window, &part, 0) };
        }
        // SAFETY: As above. Windows paints only when no input waits, so a moving mouse would
        // hold the picture back until it stops. One picture for each frame of the screen is
        // enough, and the next one starts from the newest position of the mouse.
        unsafe {
            UpdateWindow(window);
            DwmFlush();
        }
    }

    fn whole(&self) -> Region {
        let (right, bottom) = self.picture.size;
        Region {
            left: 0,
            top: 0,
            right,
            bottom,
        }
    }

    /// The mouse can leave the screen during a drag.
    fn point(&self, position: LPARAM) -> (i32, i32) {
        let (width, height) = self.picture.size;
        let (x, y) = (position as i16, (position >> 16) as i16);
        (i32::from(x).clamp(0, width), i32::from(y).clamp(0, height))
    }
}

/// Covers the screen at this position with its screenshot until the user selects a region.
/// Returns nothing after Esc or a right click. The app below stays active, like on macOS.
/// Blocks, so it needs a thread of its own.
pub fn select(image: &RgbaImage, (x, y): (i32, i32)) -> Result<Option<Region>, String> {
    let picture = Picture::new(image);
    let (width, height) = picture.size;
    let failed = || std::io::Error::last_os_error().to_string();
    // SAFETY: Every handle is checked before its use and freed once at the end. The view
    // outlives the window, which is gone when the loop of messages ends.
    unsafe {
        let memory = CreateCompatibleDC(null_mut());
        if memory.is_null() {
            return Err(failed());
        }
        let (bitmap, canvas) = match bitmap(memory, picture.size) {
            Some(bitmap) => bitmap,
            None => {
                let error = failed();
                DeleteDC(memory);
                return Err(error);
            }
        };
        let before = SelectObject(memory, bitmap as HGDIOBJ);
        std::ptr::copy_nonoverlapping(picture.bright.as_ptr(), canvas, picture.bright.len());
        let view = View {
            picture,
            canvas,
            memory,
            scale: Cell::new(1.),
            start: Cell::default(),
            region: Cell::default(),
            chosen: Cell::default(),
        };

        let program = GetModuleHandleW(null());
        // A new thread starts with an arrow, which would show for a moment.
        let crosshair = LoadCursorW(null_mut(), IDC_CROSS);
        SetCursor(crosshair);
        // It stays registered for the next selection, so a second registration may fail.
        RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(receive),
            hInstance: program,
            hCursor: crosshair,
            lpszClassName: w!("AscSelection"),
            ..Default::default()
        });
        let window = CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            w!("AscSelection"),
            w!("Select a region"),
            WS_POPUP,
            x,
            y,
            width,
            height,
            null_mut(),
            null_mut(),
            program,
            null(),
        );
        let result = if window.is_null() {
            Err(failed())
        } else {
            SetWindowLongPtrW(window, GWLP_USERDATA, &raw const view as isize);
            view.scale.set(GetDpiForWindow(window).max(96) as f32 / 96.);
            // Without the keyboard focus, this is how Esc arrives.
            RegisterHotKey(window, 1, 0, u32::from(VK_ESCAPE));
            reveal(window);
            let mut message = MSG::default();
            while GetMessageW(&mut message, null_mut(), 0, 0) > 0 {
                DispatchMessageW(&message);
            }
            Ok(view.chosen.get())
        };
        SelectObject(memory, before);
        DeleteObject(bitmap as HGDIOBJ);
        DeleteDC(memory);
        result
    }
}

unsafe fn bitmap(memory: HDC, (width, height): (i32, i32)) -> Option<(HBITMAP, *mut u32)> {
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            // Negative, so the first row is the top one.
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut pixels: *mut c_void = null_mut();
    let bitmap = CreateDIBSection(memory, &info, DIB_RGB_COLORS, &mut pixels, null_mut(), 0);
    (!bitmap.is_null() && !pixels.is_null()).then_some((bitmap, pixels.cast()))
}

/// Shows the window and paints it right away, before the next frame of the screen.
unsafe fn reveal(window: HWND) {
    ShowWindow(window, SW_SHOWNOACTIVATE);
    UpdateWindow(window);
    // A still mouse gets the new cursor too.
    let mut mouse = POINT::default();
    if GetCursorPos(&mut mouse) != 0 {
        SetCursorPos(mouse.x, mouse.y);
    }
}

unsafe extern "system" fn receive(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    // SAFETY: `select` stores a view that outlives the window, and only shared access is used.
    let Some(view) = (GetWindowLongPtrW(window, GWLP_USERDATA) as *const View).as_ref() else {
        return DefWindowProcW(window, message, wparam, lparam);
    };
    match message {
        WM_PAINT => {
            let mut paint = PAINTSTRUCT::default();
            let screen = BeginPaint(window, &mut paint);
            let RECT {
                left,
                top,
                right,
                bottom,
            } = paint.rcPaint;
            let (width, height) = (right - left, bottom - top);
            BitBlt(
                screen,
                left,
                top,
                width,
                height,
                view.memory,
                left,
                top,
                SRCCOPY,
            );
            EndPaint(window, &paint);
        }
        WM_ERASEBKGND => return 1,
        WM_MOUSEACTIVATE => return MA_NOACTIVATE as LRESULT,
        WM_LBUTTONDOWN => {
            view.start.set(Some(view.point(lparam)));
            SetCapture(window);
        }
        WM_MOUSEMOVE => {
            if let Some(start) = view.start.get() {
                view.show(window, Region::between(start, view.point(lparam)));
            }
        }
        WM_LBUTTONUP => {
            // Taken first, because releasing the mouse reports that the drag was interrupted.
            if let Some(start) = view.start.take() {
                let region = Region::between(start, view.point(lparam));
                ReleaseCapture();
                view.chosen.set(region);
                if region.is_some() {
                    DestroyWindow(window);
                } else {
                    view.show(window, None);
                }
            }
        }
        WM_CAPTURECHANGED => {
            if view.start.take().is_some() {
                view.show(window, None);
            }
        }
        WM_RBUTTONUP | WM_HOTKEY => {
            view.start.set(None);
            DestroyWindow(window);
        }
        WM_DESTROY => PostQuitMessage(0),
        _ => return DefWindowProcW(window, message, wparam, lparam),
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;
    use xcap::image::Rgba;

    const SIZE: (i32, i32) = (200, 120);
    const ALL: Region = Region {
        left: 0,
        top: 0,
        right: SIZE.0,
        bottom: SIZE.1,
    };

    fn picture() -> Picture {
        Picture::new(&RgbaImage::from_fn(200, 120, |x, y| {
            Rgba([x as u8, y as u8, 100, 255])
        }))
    }

    fn drawn(picture: &Picture, region: Option<Region>) -> Vec<u32> {
        let mut canvas = vec![0; picture.bright.len()];
        picture.draw(&mut canvas, ALL, region, 1.);
        canvas
    }

    #[test]
    fn a_click_selects_nothing_and_a_drag_works_in_every_direction() {
        assert_eq!(Region::between((50, 50), (52, 90)), None);
        let region = Region::between((20, 30), (90, 80));
        assert!(region.is_some());
        assert_eq!(Region::between((90, 80), (20, 30)), region);
        assert_eq!(Region::between((20, 80), (90, 30)), region);
    }

    #[test]
    fn the_screen_is_unchanged_without_a_region_and_bright_inside_one() {
        let picture = picture();
        assert_eq!(drawn(&picture, None), picture.bright);
        let canvas = drawn(&picture, Region::between((40, 30), (140, 90)));
        let at = |x: usize, y: usize| y * 200 + x;
        for inside in [at(40, 60), at(139, 60), at(90, 30), at(90, 89), at(90, 60)] {
            assert_eq!(canvas[inside], picture.bright[inside]);
        }
        for outside in [at(0, 0), at(37, 60), at(142, 60), at(90, 27), at(90, 92)] {
            assert_eq!(canvas[outside], picture.dark[outside]);
        }
        // The line around it, and a round corner.
        assert_eq!(
            canvas[at(39, 60)],
            mix(picture.dark[at(39, 60)], 0xFF_FFFF, 0.95)
        );
        assert_ne!(canvas[at(40, 30)], picture.bright[at(40, 30)]);
    }

    #[test]
    fn a_drag_redraws_everything_that_changed() {
        let picture = picture();
        let start = (60, 50);
        let ends = [
            (190, 110),
            (180, 112),
            (184, 100),
            (199, 119),
            (70, 60),
            (5, 2),
            (9, 12),
            (199, 4),
            (120, 119),
            (0, 119),
        ];
        let mut old = Region::between(start, (100, 80)).unwrap();
        let mut canvas = drawn(&picture, Some(old));
        for end in ends {
            let new = Region::between(start, end).unwrap();
            for part in old.changes(new, edge(1.), SIZE) {
                picture.draw(&mut canvas, part, Some(new), 1.);
            }
            assert!(canvas == drawn(&picture, Some(new)), "{end:?}");
            old = new;
        }
    }

    #[test]
    fn every_pixel_follows_the_shape_of_the_region() {
        let picture = picture();
        for (scale, end) in [
            (1., (160, 100)),
            (1.5, (160, 100)),
            (2., (50, 95)),
            (1., (45, 36)),
        ] {
            let region = Region::between((40, 30), end).unwrap();
            let mut canvas = vec![0; picture.bright.len()];
            picture.draw(&mut canvas, ALL, Some(region), scale);
            for (at, color) in canvas.into_iter().enumerate() {
                let point = ((at % 200) as i32, (at / 200) as i32);
                assert_eq!(
                    color,
                    picture.pixel(at, region.cover(point, scale)),
                    "{point:?}"
                );
            }
        }
    }
}
