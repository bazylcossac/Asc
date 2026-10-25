import { useAppContext } from "./Providers/AppProvider";

const SelectedAreaComponent = () => {
  const { selectedArea } = useAppContext();

  if (!selectedArea) return null;
  return (
    <div
      className="fixed pointer-events-none z-[9998]"
      style={{
        left: `${selectedArea.x}px`,
        top: `${selectedArea.y}px`,
        width: `${selectedArea.width}px`,
        height: `${selectedArea.height}px`,
      }}
    >
      <div
        className="absolute inset-0 animate-subtle-pulse"
        style={{ padding: "2.5px" }}
      >
        <div
          className="absolute inset-0 rounded-[12px] shadow-[0_0_20px_rgba(124,131,255,0.4),0_0_10px_rgba(94,230,255,0.3)]"
          style={{
            background:
              "linear-gradient(120deg, rgba(124,131,255,0.65), rgba(94,230,255,0.65), rgba(124,247,197,0.65))",
          }}
        />
        <div
          className="absolute inset-[2.5px] rounded-[9.5px] bg-transparent"
          style={{
            backdropFilter: "blur(0px)",
          }}
        />
      </div>
    </div>
  );
};

export default SelectedAreaComponent;
