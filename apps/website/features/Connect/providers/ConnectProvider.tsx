import { EXTENSION_MESSAGES } from "@/globals/globals";
import useIsMobile from "@/hooks/useIsMobile";
import { createMessageListener } from "@/utils/post-message";
import {
  createContext,
  Dispatch,
  PropsWithChildren,
  SetStateAction,
  useContext,
  useEffect,
  useState,
} from "react";

type ConnectStatus = "connect" | "connecting" | "error" | "success";

type ConnectContextType = {
  connectStatus: ConnectStatus;
  userDeviceId: string | null;
  setUserDeviceId: Dispatch<SetStateAction<string | null>>;
  setConnectStatus: Dispatch<SetStateAction<ConnectStatus>>;
  token: string | null;
  setToken: Dispatch<SetStateAction<string | null>>;
  errorMessage: string;
  setErrorMessage: Dispatch<SetStateAction<string>>;
  isMobile: boolean;
};

const ConnectContext = createContext<ConnectContextType | null>(null);

const ConnectProvider = ({ children }: PropsWithChildren) => {
  const [connectStatus, setConnectStatus] = useState<ConnectStatus>("connect");
  const [token, setToken] = useState<string | null>(null);
  const [userDeviceId, setUserDeviceId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const isMobile = useIsMobile();

  useEffect(() => {
    if (connectStatus !== "connecting") {
      return;
    }
    const timeout = setTimeout(() => {
      setConnectStatus("error");
    }, 5000);

    return () => {
      clearTimeout(timeout);
    };
  }, [connectStatus]);

  useEffect(() => {
    const cleanupError = createMessageListener({
      messageType: EXTENSION_MESSAGES.EXTENSION_ERROR,
      onMessage: (data) => {
        console.log("GOT EXTENSION ERROR", data);
        const errorMessage = data?.message || "An unknown error occurred.";
        setErrorMessage(errorMessage);
        setConnectStatus("error");
      },
    });

    const cleanupPaired = createMessageListener({
      messageType: EXTENSION_MESSAGES.EXTENSION_PAIRED,
      onMessage: (data) => {
        console.log("GOT EXTENSION PAIRED", data);
        const deviceId = data?.deviceId;
        if (deviceId) {
          setUserDeviceId(deviceId);
        }
        setConnectStatus("success");
        setErrorMessage("");
      },
    });

    return () => {
      cleanupError();
      cleanupPaired();
    };
  }, [connectStatus]);

  return (
    <ConnectContext.Provider
      value={{
        connectStatus,
        setConnectStatus,
        token,
        setToken,
        userDeviceId,
        setUserDeviceId,
        isMobile,
        errorMessage,
        setErrorMessage,
      }}
    >
      {children}
    </ConnectContext.Provider>
  );
};

export default ConnectProvider;

export const useConnect = () => {
  const context = useContext(ConnectContext);

  if (!context) {
    throw new Error("useConnectProvider must be used within a ConnectProvider");
  }

  return context;
};
