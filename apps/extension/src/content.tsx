import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

window.addEventListener("asc-init", ((event: CustomEvent) => {
  const root = event.detail.root;
  if (root) {
    const reactRoot = createRoot(root);
    reactRoot.render(<App />);
  }
}) as EventListener);
