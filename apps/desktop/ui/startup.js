// Runs before the first paint, so the window never opens in another theme or size.
document.documentElement.dataset.theme = localStorage.getItem("theme") || "dark";
// The overlay is the same chat as a small card over other apps.
const overlay = window.__TAURI__.window.getCurrentWindow().label.startsWith("overlay");
document.documentElement.classList.toggle("overlay", overlay);
// The sign-in screen replaces the chat at the first start, so the chat must not show first.
if (!overlay && !localStorage.getItem("welcomed")) document.documentElement.dataset.greeting = "";
if (Number(localStorage.getItem("zoom"))) {
  window.__TAURI__.webview.getCurrentWebview().setZoom(Number(localStorage.getItem("zoom"))).catch(() => {});
}
