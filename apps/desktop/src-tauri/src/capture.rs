#[cfg(windows)]
use crate::region_windows;
use crate::{
    claude, dashboard, escape,
    overlay::{self, Area},
    placing, suggestions,
};
use base64::{engine::general_purpose::STANDARD, Engine};
#[cfg(any(target_os = "linux", test))]
use serde::Deserialize;
use serde::Serialize;
use std::{
    io::Cursor,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
#[cfg(target_os = "linux")]
use tauri::{WebviewUrl, WebviewWindowBuilder};
use xcap::image::{DynamicImage, ImageFormat, ImageReader, Limits};
#[cfg(not(target_os = "macos"))]
use {std::time::Duration, tauri::Monitor};

#[cfg(target_os = "linux")]
struct Frame {
    image: DynamicImage,
    preview: String,
}

/// A finished capture for the window that asked for it.
#[derive(Serialize)]
pub struct Capture {
    image: String,
    /// It joins the message in a chat that is already open. Otherwise it starts a new thread.
    add: bool,
}

#[derive(Default)]
pub struct Selection {
    busy: AtomicBool,
    /// The window that receives the capture.
    origin: Mutex<String>,
    /// The windows that made room for the selection. The last one goes back on top.
    hidden: Mutex<Vec<String>>,
    #[cfg(target_os = "linux")]
    frame: Mutex<Option<Frame>>,
    result: Mutex<Option<Capture>>,
    error: Mutex<Option<String>>,
}

impl Selection {
    fn origin(&self) -> String {
        self.origin
            .lock()
            .map(|origin| origin.clone())
            .unwrap_or_default()
    }

    fn take_hidden(&self) -> Vec<String> {
        self.hidden
            .lock()
            .map(|mut hidden| std::mem::take(&mut *hidden))
            .unwrap_or_default()
    }
}

fn png_data(image: &DynamicImage) -> Result<String, String> {
    let mut buffer = Cursor::new(Vec::new());
    image
        .write_to(&mut buffer, ImageFormat::Png)
        .map_err(|error| error.to_string())?;
    Ok(png_url(buffer.get_ref()))
}

fn png_url(bytes: &[u8]) -> String {
    format!("data:image/png;base64,{}", STANDARD.encode(bytes))
}

/// A picture in the form that a message takes, no larger than the providers need.
pub fn attachable(image: DynamicImage) -> Result<String, String> {
    png_data(&match image.width().max(image.height()) > 2400 {
        true => image.thumbnail(2400, 2400),
        false => image,
    })
}

pub fn write_attachments(images: &[String], paths: &[PathBuf]) -> Result<(), String> {
    images
        .iter()
        .zip(paths)
        .try_for_each(|(image, path)| write_attachment(image, path))
}

pub fn write_attachment(data: &str, path: &Path) -> Result<(), String> {
    let (header, bytes) = data.split_once(',').ok_or("Invalid image attachment.")?;
    let format = match header {
        "data:image/png;base64" => ImageFormat::Png,
        "data:image/jpeg;base64" => ImageFormat::Jpeg,
        _ => return Err("Attach a PNG or JPEG image.".into()),
    };
    if bytes.len() > 18 * 1024 * 1024 {
        return Err("This image is too large. Try a smaller region.".into());
    }
    let data = STANDARD
        .decode(bytes)
        .map_err(|_| "Invalid image attachment.")?;
    let mut reader = ImageReader::with_format(Cursor::new(&data), format);
    let mut limits = Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(96 * 1024 * 1024);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|_| "Asc could not open this image.")?;
    let image = if image.width().max(image.height()) > 2400 {
        image.thumbnail(2400, 2400)
    } else if format == ImageFormat::Png {
        // Decoding proved that the file is valid. Encoding it again takes far longer.
        return std::fs::write(path, data).map_err(|error| error.to_string());
    } else {
        image
    };
    image
        .save_with_format(path, ImageFormat::Png)
        .map_err(|error| error.to_string())
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
}

#[cfg(not(target_os = "macos"))]
fn screen_at(point: Option<(i32, i32)>) -> Result<DynamicImage, String> {
    let monitor = match point {
        Some((x, y)) => xcap::Monitor::from_point(x, y).map_err(|error| error.to_string())?,
        None => xcap::Monitor::all()
            .map_err(|error| error.to_string())?
            .into_iter()
            .find(|monitor| monitor.is_primary().unwrap_or(false))
            .ok_or("No screen found.")?,
    };
    let image = monitor.capture_image().map_err(|error| {
        format!("Screen capture failed. Check your system’s screen capture permission. {error}")
    })?;
    Ok(DynamicImage::ImageRgba8(image))
}

#[cfg(target_os = "linux")]
fn frame_at(point: Option<(i32, i32)>) -> Result<Frame, String> {
    let image = screen_at(point)?;
    let preview = png_data(&image.thumbnail(1600, 1600))?;
    Ok(Frame { image, preview })
}

/// The screen with the mouse and the mouse itself, or the main screen without a point.
#[cfg(not(target_os = "macos"))]
fn pointed_screen(app: &AppHandle) -> Result<(Monitor, Option<(i32, i32)>), String> {
    let cursor = app.cursor_position().ok();
    let monitor = cursor.and_then(|point| app.monitor_from_point(point.x, point.y).ok().flatten());
    let point = cursor
        .filter(|_| monitor.is_some())
        .map(|point| (point.x as i32, point.y as i32));
    monitor
        .or_else(|| app.primary_monitor().ok().flatten())
        .map(|monitor| (monitor, point))
        .ok_or("No screen found.".into())
}

#[cfg(not(target_os = "macos"))]
fn crop(image: &DynamicImage, x: u32, y: u32, width: u32, height: u32) -> Result<String, String> {
    let cropped = image.crop_imm(x, y, width, height);
    if width.max(height) > 2400 {
        png_data(&cropped.thumbnail(2400, 2400))
    } else {
        png_data(&cropped)
    }
}

#[cfg(target_os = "linux")]
fn surface(app: &AppHandle, monitor: &Monitor) -> Result<(), String> {
    let window =
        WebviewWindowBuilder::new(app, "selection", WebviewUrl::App("selection.html".into()))
            .title("Select a region")
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .visible(false)
            .build()
            .map_err(|error| error.to_string())?;
    let show = || -> tauri::Result<()> {
        window.set_position(*monitor.position())?;
        window.set_size(*monitor.size())?;
        if super::wayland() {
            window.set_fullscreen(true)?;
        }
        window.show()?;
        window.set_focus()
    };
    if let Err(error) = show() {
        let _ = window.destroy();
        return Err(error.to_string());
    }
    Ok(())
}

/// The user selects a region now.
pub fn selecting(app: &AppHandle) -> bool {
    app.state::<Selection>().busy.load(Ordering::Acquire)
}

/// Captures for the overlay. Only the desktop window's own button captures for that window.
pub fn start(app: AppHandle) {
    let origin = overlay::target(&app);
    start_for(app, origin);
}

pub fn start_for(app: AppHandle, origin: String) {
    // The stand-ins of the chats would be in the picture.
    if placing::active(&app) {
        return;
    }
    let state = app.state::<Selection>();
    if state.busy.swap(true, Ordering::AcqRel) {
        return;
    }
    // From now on Esc cancels the selection, also when cards stay on the screen.
    escape::sync(&app);
    // The dashboard is a page in the browser, so it has no window to hide.
    let mut windows = if overlay::is_card(&origin) {
        overlay::open_cards(&app)
    } else {
        app.get_webview_window(&origin)
            .filter(|window| window.is_visible().unwrap_or(false))
            .into_iter()
            .collect()
    };
    windows.sort_by_key(|window| window.label() == origin);
    if let Ok(mut hidden) = state.hidden.lock() {
        *hidden = windows
            .iter()
            .map(|window| window.label().to_owned())
            .collect();
    }
    if let Ok(mut current) = state.origin.lock() {
        *current = origin;
    }

    #[cfg(target_os = "macos")]
    // Both Core Graphics functions take no arguments and return the current permission state.
    if !unsafe { CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() } {
        report_error(
            &app,
            "Allow screen recording in System Settings → Privacy & Security → Screen & System Audio Recording, then reopen Asc.".into(),
        );
        return;
    }

    for window in windows {
        if let Err(error) = window.hide() {
            report_error(&app, error.to_string());
            return;
        }
    }
    suggestions::prepare(&app);
    start_selection(app);
}

/// Hands the image to the window that asked for it.
fn deliver(
    app: &AppHandle,
    data: String,
    place: Option<(tauri::Monitor, Area)>,
) -> Result<(), String> {
    let state = app.state::<Selection>();
    let origin = state.origin();
    let mut hidden = state.take_hidden();
    let open = hidden.contains(&origin);
    *state.result.lock().map_err(|error| error.to_string())? = Some(Capture {
        image: data,
        add: open || origin == "main" || dashboard::is_page(&origin),
    });
    // Nothing is left to bring back when the selection closes.
    state.busy.store(false, Ordering::Release);
    escape::sync(app);
    if origin == "main" {
        super::open_chat(app).map_err(|error| error.to_string())?;
        let _ = app.emit_to("main", "asc:capture-ready", ());
        return Ok(());
    }
    if dashboard::is_page(&origin) {
        let _ = app.emit_to(origin, "asc:capture-ready", ());
        return Ok(());
    }
    hidden.retain(|label| *label != origin);
    restore(app, hidden);
    if let Some((monitor, region)) = place {
        overlay::aim(app, &origin, &monitor, Some(region), open);
    } else if !open {
        overlay::aim_corner(app, &origin);
    }
    overlay::request(app, &origin)
}

#[cfg(not(target_os = "linux"))]
fn start_selection(app: AppHandle) {
    // The chat loads while the user selects, so it can appear right after.
    let origin = app.state::<Selection>().origin();
    if overlay::is_card(&origin) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move { overlay::prepare(&app, &origin) });
    }
    tauri::async_runtime::spawn(async move {
        match select_region(&app).await {
            Ok(Some((data, place))) => {
                if let Err(error) = deliver(&app, data, place) {
                    report_error(&app, error);
                }
            }
            Ok(None) => dismiss(&app),
            Err(error) => report_error(&app, error),
        }
    });
}

#[cfg(target_os = "macos")]
async fn select_region(
    app: &AppHandle,
) -> Result<Option<(String, Option<(tauri::Monitor, Area)>)>, String> {
    let (done, selected) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        if let Some(main) = objc2::MainThreadMarker::new() {
            crate::region::select(main, done);
        }
    })
    .map_err(|error| error.to_string())?;
    let Some(region) = selected.await.map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    let directory = tempfile::tempdir().map_err(|error| error.to_string())?;
    let path = directory.path().join("capture.png");
    let output = tokio::process::Command::new("/usr/sbin/screencapture")
        .args(["-x", "-t", "png"])
        .arg(format!(
            "-R{},{},{},{}",
            region.x, region.y, region.width, region.height
        ))
        .arg(&path)
        .kill_on_drop(true)
        .output()
        .await
        .map_err(|error| error.to_string())?;
    if !output.status.success() && (!output.stderr.is_empty() || output.status.code().is_none()) {
        let details = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Screen capture failed. {}", details.trim())
            .trim_end()
            .into());
    }

    let data = tauri::async_runtime::spawn_blocking(move || {
        let capture = load_native_capture(&path);
        drop(directory);
        capture
    })
    .await
    .map_err(|error| error.to_string())??;
    let (x, y) = (region.x + region.width / 2., region.y + region.height / 2.);
    // macOS looks monitors up in points.
    let monitor = app.monitor_from_point(x, y).ok().flatten();
    Ok(data.map(|data| (data, monitor.map(|monitor| (monitor, region)))))
}

#[cfg(windows)]
async fn select_region(
    app: &AppHandle,
) -> Result<Option<(String, Option<(tauri::Monitor, Area)>)>, String> {
    let (monitor, point) = pointed_screen(app)?;
    let state = app.state::<Selection>();
    if state.hidden.lock().is_ok_and(|hidden| !hidden.is_empty()) {
        // The closing animation of the hidden windows would be in the picture.
        tokio::time::sleep(Duration::from_millis(180)).await;
    }
    let position = *monitor.position();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        let image = screen_at(point)?;
        let screen = image.as_rgba8().ok_or("Screen capture failed.")?;
        let region = region_windows::select(screen, (position.x, position.y))?;
        let Some(region_windows::Region {
            left,
            top,
            right,
            bottom,
        }) = region
        else {
            return Ok(None);
        };
        let size = ((right - left) as u32, (bottom - top) as u32);
        let data = crop(&image, left as u32, top as u32, size.0, size.1)?;
        let across = |x: i32| f64::from(x) / f64::from(image.width());
        let down = |y: i32| f64::from(y) / f64::from(image.height());
        Ok::<_, String>(Some((
            data,
            [across(left), down(top), across(right), down(bottom)],
        )))
    })
    .await
    .map_err(|error| error.to_string())??;
    Ok(selected.map(|(data, part)| {
        let area = overlay::part_of(&monitor, part);
        (data, Some((monitor, area)))
    }))
}

#[cfg(target_os = "macos")]
fn load_native_capture(path: &Path) -> Result<Option<String>, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    let reader = || ImageReader::with_format(Cursor::new(&bytes), ImageFormat::Png);
    let (width, height) = reader()
        .into_dimensions()
        .map_err(|error| error.to_string())?;
    if width.max(height) <= 2400 {
        return Ok(Some(png_url(&bytes)));
    }
    let image = reader().decode().map_err(|error| error.to_string())?;
    png_data(&image.thumbnail(2400, 2400)).map(Some)
}

#[cfg(target_os = "linux")]
fn start_selection(app: AppHandle) {
    let (geometry, point) = match pointed_screen(&app) {
        Ok(screen) => screen,
        Err(error) => return report_error(&app, error),
    };
    let origin = app.state::<Selection>().origin();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(180)).await;
        let result = tauri::async_runtime::spawn_blocking(move || frame_at(point)).await;
        match result {
            Ok(Ok(frame)) => {
                if let Ok(mut stored) = app.state::<Selection>().frame.lock() {
                    *stored = Some(frame);
                }
                if let Err(error) = surface(&app, &geometry) {
                    return report_error(&app, error);
                }
                if overlay::is_card(&origin) {
                    let _ = overlay::prepare(&app, &origin);
                }
            }
            Ok(Err(error)) => report_error(&app, error),
            Err(error) => report_error(&app, error.to_string()),
        }
    });
}

fn report_error(app: &AppHandle, error: String) {
    let state = app.state::<Selection>();
    let origin = state.origin();
    let mut hidden = state.take_hidden();
    let open = hidden.contains(&origin);
    hidden.retain(|label| *label != origin);
    // A new card finds its place among the ones on the screen.
    restore(app, hidden);
    if !open && overlay::is_card(&origin) {
        overlay::aim_corner(app, &origin);
    }
    // The error needs the window even if it was closed before.
    state.busy.store(true, Ordering::Release);
    if let Ok(mut hidden) = state.hidden.lock() {
        *hidden = match dashboard::is_page(&origin) {
            true => Vec::new(),
            false => vec![origin.clone()],
        };
    }
    if let Ok(mut stored) = state.error.lock() {
        *stored = Some(error);
    }
    dismiss(app);
    let _ = app.emit_to(origin, "asc:capture-error", ());
}

/// Shows windows that made room for the selection.
fn restore(app: &AppHandle, labels: Vec<String>) {
    for label in labels {
        if label == "main" {
            let _ = super::open_chat(app);
        } else if let Some(window) = app.get_webview_window(&label) {
            let _ = overlay::show(&window);
        } else {
            let _ = overlay::request(app, &label);
        }
    }
}

pub fn dismiss(app: &AppHandle) {
    let state = app.state::<Selection>();
    if !state.busy.swap(false, Ordering::AcqRel) {
        return;
    }
    #[cfg(target_os = "linux")]
    if let Ok(mut frame) = state.frame.lock() {
        frame.take();
    }
    restore(app, state.take_hidden());
    escape::sync(app);
    // No screenshot is coming.
    claude::close_ready();
}

#[tauri::command]
pub fn begin_capture(window: WebviewWindow) {
    let origin = window.label();
    if origin == "main" || overlay::is_card(origin) {
        start_for(window.app_handle().clone(), origin.to_owned());
    }
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn capture_preview(window: WebviewWindow) -> Result<String, String> {
    if window.label() != "selection" {
        return Err("Selection window required.".into());
    }
    window
        .state::<Selection>()
        .frame
        .lock()
        .map_err(|error| error.to_string())?
        .as_ref()
        .map(|frame| frame.preview.clone())
        .ok_or("Capture has expired.".into())
}

#[cfg(any(target_os = "linux", test))]
#[derive(Deserialize)]
pub struct Region {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

#[cfg(any(target_os = "linux", test))]
impl Region {
    fn pixels(&self, width: u32, height: u32) -> Result<(u32, u32, u32, u32), String> {
        let ratios = [self.left, self.top, self.right, self.bottom];
        if ratios.iter().any(|ratio| !(0. ..=1.).contains(ratio))
            || self.left >= self.right
            || self.top >= self.bottom
        {
            return Err("Select a valid screen region.".into());
        }
        let left = (self.left * f64::from(width)).floor() as u32;
        let top = (self.top * f64::from(height)).floor() as u32;
        let right = (self.right * f64::from(width)).ceil() as u32;
        let bottom = (self.bottom * f64::from(height)).ceil() as u32;
        if right - left < 3 || bottom - top < 3 {
            return Err("Select a larger region.".into());
        }
        Ok((left, top, right - left, bottom - top))
    }
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn finish_capture(window: WebviewWindow, region: Region) -> Result<(), String> {
    if window.label() != "selection" {
        return Err("Selection window required.".into());
    }
    let area = [region.left, region.top, region.right, region.bottom];
    let state = window.state::<Selection>();
    let (frame, (x, y, width, height)) = {
        let mut stored = state.frame.lock().map_err(|error| error.to_string())?;
        let image = &stored.as_ref().ok_or("Capture has expired.")?.image;
        let bounds = region.pixels(image.width(), image.height())?;
        (stored.take().ok_or("Capture has expired.")?, bounds)
    };
    let data =
        tauri::async_runtime::spawn_blocking(move || crop(&frame.image, x, y, width, height))
            .await
            .map_err(|error| error.to_string())??;
    if !state.busy.load(Ordering::Acquire) {
        return Err("Capture has expired.".into());
    }
    let app = window.app_handle();
    let place = window
        .current_monitor()
        .ok()
        .flatten()
        .map(|monitor| (monitor.clone(), overlay::part_of(&monitor, area)));
    // Closing the selection first must not bring the old windows back.
    state.busy.store(false, Ordering::Release);
    window.destroy().map_err(|error| error.to_string())?;
    deliver(app, data, place)
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn cancel_capture(window: WebviewWindow) {
    if window.label() == "selection" {
        let _ = window.destroy();
    }
}

#[tauri::command]
pub fn take_capture(window: WebviewWindow) -> Option<Capture> {
    take(window.app_handle(), window.label())
}

pub fn take(app: &AppHandle, label: &str) -> Option<Capture> {
    let state = app.state::<Selection>();
    if label != state.origin() {
        return None;
    }
    let mut result = state.result.lock().ok()?;
    result.take()
}

#[tauri::command]
pub fn take_capture_error(window: WebviewWindow) -> Option<String> {
    take_error(window.app_handle(), window.label())
}

pub fn take_error(app: &AppHandle, label: &str) -> Option<String> {
    let state = app.state::<Selection>();
    if label != state.origin() {
        return None;
    }
    let mut error = state.error.lock().ok()?;
    error.take()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn native_capture_returns_the_original_png_or_resizes_a_large_region() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("capture.png");
        assert!(load_native_capture(&path).unwrap().is_none());

        DynamicImage::new_rgb8(300, 100).save(&path).unwrap();
        let data = load_native_capture(&path).unwrap().unwrap();
        assert_eq!(data, png_url(&std::fs::read(&path).unwrap()));

        DynamicImage::new_rgb8(3000, 100).save(&path).unwrap();
        let data = load_native_capture(&path).unwrap().unwrap();
        let bytes = STANDARD.decode(data.split_once(',').unwrap().1).unwrap();
        let size = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Png)
            .into_dimensions()
            .unwrap();
        assert_eq!(size, (2400, 80));
    }

    #[test]
    fn preview_coordinates_scale_to_original_pixels() {
        let selection = Region {
            left: 0.25,
            top: 0.5,
            right: 0.75,
            bottom: 1.,
        };
        assert_eq!(
            selection.pixels(3840, 2160).unwrap(),
            (960, 1080, 1920, 1080)
        );
    }

    #[test]
    fn invalid_or_empty_selection_cannot_crop() {
        let selection = Region {
            left: f64::NAN,
            top: 0.,
            right: 1.,
            bottom: 1.,
        };
        assert!(selection.pixels(100, 100).is_err());
        let selection = Region {
            left: 0.5,
            top: 0.,
            right: 0.5,
            bottom: 1.,
        };
        assert!(selection.pixels(100, 100).is_err());
    }
}
