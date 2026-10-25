import { createRoot } from "react-dom/client";
import Toast from "@/components/ui/toast";

type ToastOptions = {
  duration?: number;
  type?: "success" | "error" | "info" | "warning";
};

let toastContainer: HTMLElement | null = null;
const activeToasts: Map<number, HTMLElement> = new Map();
let toastId = 0;

function getToastContainer(): HTMLElement {
  if (toastContainer) return toastContainer;

  const shadowRoot = document.getElementById("asc-overlay-root")
    ?.shadowRoot;

  if (!shadowRoot) {
    throw new Error("Shadow root not found");
  }

  toastContainer = shadowRoot.querySelector("[data-toast-container]");

  if (!toastContainer) {
    toastContainer = document.createElement("div");
    toastContainer.setAttribute("data-toast-container", "true");
    toastContainer.style.position = "fixed";
    toastContainer.style.top = "16px";
    toastContainer.style.right = "16px";
    toastContainer.style.zIndex = "999999";
    toastContainer.style.display = "flex";
    toastContainer.style.flexDirection = "column";
    toastContainer.style.gap = "8px";
    toastContainer.style.pointerEvents = "none";
    shadowRoot.appendChild(toastContainer);
  }

  return toastContainer;
}


export function toast(message: string, options: ToastOptions = {}): number {
  const { duration = 3000, type = "success" } = options;
  const container = getToastContainer();
  const id = ++toastId;

  const toastEl = document.createElement("div");
  container.appendChild(toastEl);
  activeToasts.set(id, toastEl);

  const root = createRoot(toastEl);

  const close = () => {
    toastEl.style.animation = "slideOut 0.2s ease-out";
    setTimeout(() => {
      root.unmount();
      toastEl.remove();
      activeToasts.delete(id);
    }, 200);
  };

  root.render(<Toast message={message} type={type} onClose={close} />);

  if (duration > 0) {
    setTimeout(close, duration);
  }

  return id;
}

toast.success = (message: string, options?: Omit<ToastOptions, "type">) =>
  toast(message, { ...options, type: "success" });

toast.error = (message: string, options?: Omit<ToastOptions, "type">) =>
  toast(message, { ...options, type: "error" });

toast.info = (message: string, options?: Omit<ToastOptions, "type">) =>
  toast(message, { ...options, type: "info" });

toast.warning = (message: string, options?: Omit<ToastOptions, "type">) =>
  toast(message, { ...options, type: "warning" });
