use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use std::{
    io::Cursor,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use xcap::image::{DynamicImage, ImageFormat, ImageReader, Limits};

struct Frame {
    image: DynamicImage,
    preview: String,
}

#[derive(Default)]
pub struct Selection {
    busy: AtomicBool,
    restore_chat: AtomicBool,
    frame: Mutex<Option<Frame>>,
    result: Mutex<Option<String>>,
    error: Mutex<Option<String>>,
}

fn png_data(image: &DynamicImage) -> Result<String, String> {
    let mut buffer = Cursor::new(Vec::new());
    image
        .write_to(&mut buffer, ImageFormat::Png)
        .map_err(|error| error.to_string())?;
    Ok(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(buffer.into_inner())
    ))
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
    let mut reader = ImageReader::with_format(Cursor::new(data), format);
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
    } else {
        image
    };
    image
        .save_with_format(path, ImageFormat::Png)
        .map_err(|error| error.to_string())
}

#[cfg(target_os = "macos")]
fn screen_point(_: tauri::PhysicalPosition<f64>) -> Option<(i32, i32)> {
    use core_graphics::{
        event::CGEvent,
        event_source::{CGEventSource, CGEventSourceStateID},
    };
    let event =
        CGEvent::new(CGEventSource::new(CGEventSourceStateID::CombinedSessionState).ok()?).ok()?;
    let point = event.location();
    Some((point.x as i32, point.y as i32))
}

#[cfg(not(target_os = "macos"))]
fn screen_point(point: tauri::PhysicalPosition<f64>) -> Option<(i32, i32)> {
    Some((point.x as i32, point.y as i32))
}

fn frame_at(point: Option<(i32, i32)>) -> Result<Frame, String> {
    let monitor = match point {
        Some((x, y)) => xcap::Monitor::from_point(x, y).map_err(|error| error.to_string())?,
        None => xcap::Monitor::all()
            .map_err(|error| error.to_string())?
            .into_iter()
            .find(|monitor| monitor.is_primary().unwrap_or(false))
            .ok_or("No screen found.")?,
    };
    let image = DynamicImage::ImageRgba8(monitor.capture_image().map_err(|error| {
        format!("Screen capture failed. Check your system’s screen capture permission. {error}")
    })?);
    let preview = png_data(&image.thumbnail(1600, 1600))?;
    Ok(Frame { image, preview })
}

fn surface(
    app: &AppHandle,
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
) -> Result<(), String> {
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
        window.set_position(position)?;
        window.set_size(size)?;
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

pub fn start(app: AppHandle) {
    let state = app.state::<Selection>();
    if state.busy.swap(true, Ordering::AcqRel) {
        return;
    }
    let window = app.get_webview_window("main");
    let visible = window
        .as_ref()
        .is_some_and(|window| window.is_visible().unwrap_or(false));
    state.restore_chat.store(visible, Ordering::Release);
    if let Some(window) = &window {
        if let Err(error) = window.hide() {
            report_error(&app, error.to_string());
            return;
        }
    }
    let cursor = app.cursor_position().ok();
    let geometry = cursor.and_then(|point| app.monitor_from_point(point.x, point.y).ok().flatten());
    let point = if geometry.is_some() {
        cursor.and_then(screen_point)
    } else {
        None
    };
    let geometry = geometry.or_else(|| app.primary_monitor().ok().flatten());
    let Some(geometry) = geometry else {
        report_error(&app, "No screen found.".into());
        return;
    };
    let position = *geometry.position();
    let size = *geometry.size();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(180)).await;
        let result = tauri::async_runtime::spawn_blocking(move || frame_at(point)).await;
        match result {
            Ok(Ok(frame)) => {
                if let Ok(mut stored) = app.state::<Selection>().frame.lock() {
                    *stored = Some(frame);
                }
                if let Err(error) = surface(&app, position, size) {
                    report_error(&app, error);
                }
            }
            Ok(Err(error)) => report_error(&app, error),
            Err(error) => report_error(&app, error.to_string()),
        }
    });
}

fn report_error(app: &AppHandle, error: String) {
    dismiss(app);
    if let Ok(mut stored) = app.state::<Selection>().error.lock() {
        *stored = Some(error);
    }
    let _ = super::open_chat(app);
    let _ = app.emit_to("main", "asc:capture-error", ());
}

pub fn dismiss(app: &AppHandle) {
    let state = app.state::<Selection>();
    if !state.busy.swap(false, Ordering::AcqRel) {
        return;
    }
    if let Ok(mut frame) = state.frame.lock() {
        frame.take();
    }
    if state.restore_chat.swap(false, Ordering::AcqRel) {
        let _ = super::open_chat(app);
    }
}

#[tauri::command]
pub fn begin_capture(app: AppHandle) {
    start(app);
}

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

#[derive(Deserialize)]
pub struct Region {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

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

#[tauri::command]
pub async fn finish_capture(window: WebviewWindow, region: Region) -> Result<(), String> {
    if window.label() != "selection" {
        return Err("Selection window required.".into());
    }
    let state = window.state::<Selection>();
    let (frame, (x, y, width, height)) = {
        let mut stored = state.frame.lock().map_err(|error| error.to_string())?;
        let image = &stored.as_ref().ok_or("Capture has expired.")?.image;
        let bounds = region.pixels(image.width(), image.height())?;
        (stored.take().ok_or("Capture has expired.")?, bounds)
    };
    let data = tauri::async_runtime::spawn_blocking(move || {
        let cropped = frame.image.crop_imm(x, y, width, height);
        if width.max(height) > 2400 {
            png_data(&cropped.thumbnail(2400, 2400))
        } else {
            png_data(&cropped)
        }
    })
    .await
    .map_err(|error| error.to_string())??;
    if !state.busy.load(Ordering::Acquire) {
        return Err("Capture has expired.".into());
    }
    *state.result.lock().map_err(|error| error.to_string())? = Some(data);
    state.restore_chat.store(false, Ordering::Release);
    let app = window.app_handle();
    window.destroy().map_err(|error| error.to_string())?;
    super::open_chat(app).map_err(|error| error.to_string())?;
    let _ = app.emit_to("main", "asc:capture-ready", ());
    Ok(())
}

#[tauri::command]
pub fn cancel_capture(window: WebviewWindow) {
    if window.label() == "selection" {
        let _ = window.destroy();
    }
}

#[tauri::command]
pub fn take_capture(state: tauri::State<'_, Selection>) -> Option<String> {
    state.result.lock().ok()?.take()
}

#[tauri::command]
pub fn take_capture_error(state: tauri::State<'_, Selection>) -> Option<String> {
    state.error.lock().ok()?.take()
}

#[cfg(test)]
mod tests {
    use super::*;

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
