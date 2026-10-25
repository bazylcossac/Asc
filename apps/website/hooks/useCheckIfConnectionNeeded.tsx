import { useConnect } from "@/features/Connect/providers/ConnectProvider";
import { useIsDeviceConnected } from "@/features/Dashboard/components/hooks/useIsDeviceConnected";
import { EXTENSION_MESSAGES } from "@/globals/globals";
import { authClient } from "@/utils/auth";
import { createMessageListener, sendMessage } from "@/utils/post-message";
import { useEffect, useState } from "react";

const useCheckIfConnectionNeeded = () => {
  const [waitingForExtension, setWaitingForExtension] = useState(true);
  const { userDeviceId, setUserDeviceId, connectStatus, isMobile } =
    useConnect();
  const { data: userData } = authClient.useSession();
  const { isPending: isCheckingDB, data: dbConnectionData } =
    useIsDeviceConnected(
      userData?.user?.id ?? "",
      userDeviceId ?? "",
      isMobile,
    );

  useEffect(() => {
    if (isMobile) return;

    const cleanup = createMessageListener({
      messageType: EXTENSION_MESSAGES.EXTENSION_READY,
      onMessage: (data) => {
        const deviceId = data?.deviceId;
        console.log("RECEIVED EXTENSION READY", deviceId);
        setUserDeviceId(deviceId ?? null);
        setWaitingForExtension(false);
      },
      timeout: 3000,
      onTimeout: () => {
        setWaitingForExtension(false);
      },
      filter: () => !isMobile,
    });

    sendMessage({
      messageType: EXTENSION_MESSAGES.PING_EXTENSION,
    });

    return cleanup;
  }, [setUserDeviceId, isMobile]);

  const isCheckingConnection = isCheckingDB || waitingForExtension;

  const shouldConnect =
    connectStatus !== "success" &&
    !waitingForExtension &&
    (!userDeviceId || (dbConnectionData && !dbConnectionData.connected));

  return {
    isCheckingConnection,
    shouldConnect,
    waitingForExtension,
  };
};

export default useCheckIfConnectionNeeded;
