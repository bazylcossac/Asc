// Runs before the first paint, so the window never opens in another theme or size.
document.documentElement.dataset.theme = localStorage.getItem("theme") || "dark";
// The overlay is the same chat as a small card over other apps.
document.documentElement.classList.toggle("overlay", window.__TAURI__.window.getCurrentWindow().label.startsWith("overlay"));
if (Number(localStorage.getItem("zoom"))) {
  window.__TAURI__.webview.getCurrentWebview().setZoom(Number(localStorage.getItem("zoom"))).catch(() => {});
}
