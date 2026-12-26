// Runs before the first paint, so the window never opens in another theme, picture or size.
const theme = localStorage.getItem("theme") || "dark";
document.documentElement.dataset.theme = theme;
// The same choice as in showScene() of appearance.js, which takes over once the modules run.
const ownScene = localStorage.getItem("iconSceneTheme") !== theme;
const scene = ownScene ? theme : localStorage.getItem("lastIcon") || localStorage.getItem("appIcon") || "meadow";
document.documentElement.dataset.scene = scene;
document.documentElement.style.setProperty("--scene", `url("scenes/${scene}.webp")`);
// The overlay is the same chat as a small card over other apps.
const overlay = window.__TAURI__.window.getCurrentWindow().label.startsWith("overlay");
document.documentElement.classList.toggle("overlay", overlay);
// The overlay has a glass of its own, see useGlass() in overlay.js.
document.documentElement.classList.toggle("glass-input", !overlay && localStorage.getItem("glassInput") === "on");
// The sign-in screen replaces the chat at the first start, so the chat must not show first.
if (!overlay && !localStorage.getItem("welcomed")) document.documentElement.dataset.greeting = "";
// The overlay has a zoom of its own. It starts with the size from when both had the same one.
if (!localStorage.getItem("overlayZoom")) localStorage.setItem("overlayZoom", localStorage.getItem("zoom") || 1);
const startZoom = Number(localStorage.getItem(overlay ? "overlayZoom" : "zoom"));
if (startZoom) window.__TAURI__.webview.getCurrentWebview().setZoom(startZoom).catch(() => {});
