import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";

const appRoot = document.getElementById("root");
if (appRoot) {
  const root = createRoot(appRoot);
  root.render(<App />);
}
