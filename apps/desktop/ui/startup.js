// Runs before the first paint, so the window never opens in another theme, picture or size.
const theme = localStorage.getItem("theme") || "dark";
document.documentElement.dataset.theme = theme;
// The same choice as in showScene() of appearance.js, which takes over once the modules run.
const ownScene = !["dark", "light"].includes(theme) && localStorage.getItem("iconSceneTheme") !== theme;
const scene = ownScene ? theme : localStorage.getItem("lastIcon") || localStorage.getItem("appIcon") || "meadow";
document.documentElement.style.setProperty("--scene", `url("scenes/${scene}.webp")`);
// The overlay is the same chat as a small card over other apps.
const overlay = window.__TAURI__.window.getCurrentWindow().label.startsWith("overlay");
document.documentElement.classList.toggle("overlay", overlay);
// The sign-in screen replaces the chat at the first start, so the chat must not show first.
if (!overlay && !localStorage.getItem("welcomed")) document.documentElement.dataset.greeting = "";
if (Number(localStorage.getItem("zoom"))) {
  window.__TAURI__.webview.getCurrentWebview().setZoom(Number(localStorage.getItem("zoom"))).catch(() => {});
}
