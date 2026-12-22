// Runs before the first paint, so the window never opens in another theme or size.
document.documentElement.dataset.theme = localStorage.getItem("theme") || "dark";
if (Number(localStorage.getItem("zoom"))) {
  window.__TAURI__.webview.getCurrentWebview().setZoom(Number(localStorage.getItem("zoom"))).catch(() => {});
}
