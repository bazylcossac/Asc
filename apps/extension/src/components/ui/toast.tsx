import { CircleCheckIcon, XIcon } from "lucide-react";

export default function Toast({
  message,
  type = "success",
  onClose,
}: {
  message: string;
  type: string;
  onClose: () => void;
}) {
  const getIcon = () => {
    switch (type) {
      case "success":
        return <CircleCheckIcon className="size-4 text-green-500" />;
      case "error":
        return <XIcon className="size-4 text-red-500" />;
      default:
        return <CircleCheckIcon className="size-4" />;
    }
  };

  return (
    <div
      style={{
        background: "#1a1a1a",
        color: "#fff",
        border: "1px solid #333",
        borderRadius: "8px",
        padding: "12px 16px",
        minWidth: "300px",
        maxWidth: "500px",
        pointerEvents: "auto",
        display: "flex",
        alignItems: "center",
        gap: "8px",
        animation: "slideIn 0.2s ease-out",
      }}
    >
      {getIcon()}
      <span style={{ flex: 1, fontWeight: "semibold" }}>{message}</span>
      <button
        onClick={onClose}
        style={{
          background: "transparent",
          border: "none",
          color: "#999",
          cursor: "pointer",
          padding: "0",
          display: "flex",
          alignItems: "center",
        }}
      >
        <XIcon className="size-4" />
      </button>
    </div>
  );
}

