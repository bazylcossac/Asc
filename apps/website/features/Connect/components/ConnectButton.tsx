"use client";

import { Link2 } from "lucide-react";
import { useConnect } from "../providers/ConnectProvider";
import { generateSetupToken } from "@/actions/actions";

const ConnectButton = () => {
  const { setConnectStatus, setToken } = useConnect();

  const handleConnect = async () => {
    setConnectStatus("connecting");
    const { token, status } = await generateSetupToken();

    if (!status || !token) {
      setConnectStatus("error");
      return;
    }

    setToken(token);
  };

  return (
    <button
      onClick={async () => await handleConnect()}
      className="cursor-pointer w-full flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-6 py-3 font-medium text-white transition-all hover:bg-blue-700"
    >
      <Link2 className="h-5 w-5" />
      Connect to Extension
    </button>
  );
};

export default ConnectButton;
