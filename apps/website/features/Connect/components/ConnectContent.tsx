import { useConnect } from "../providers/ConnectProvider";
import ConnectButton from "./ConnectButton";
import ConnectFail from "./ConnectFail";
import ConnectLoading from "./ConnectLoading";
import ConnectSuccess from "./ConnectSuccess";

const ConnectContent = () => {
  const { connectStatus } = useConnect();

  switch (connectStatus) {
    case "connecting":
      return <ConnectLoading />;
    case "connect":
      return <ConnectButton />;
    case "error":
      return <ConnectFail />;
    case "success":
      return <ConnectSuccess />;
  }
};

export default ConnectContent;
