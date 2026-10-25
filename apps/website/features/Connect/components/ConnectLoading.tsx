import { Loader2 } from "lucide-react";
import { useConnect } from "../providers/ConnectProvider";
import { useEffect } from "react";

const ConnectLoading = () => {
  const { token, connectStatus } = useConnect();

  useEffect(() => {
    if (!token) return;
    console.log("GOT TOKEN", token);
    window.postMessage({ type: "EXTENSION_SETUP", setupToken: token }, "*");
  }, [token, connectStatus]);

  return (
    <div className="bg-blue-900/10 text-blue-400 border border-blue-500/20 flex items-center justify-center py-2 gap-2 rounded-xl">
      <Loader2 className="animate-spin" />
      <p className="font-semibold">Connecting to extension...</p>
    </div>
  );
};

export default ConnectLoading;
