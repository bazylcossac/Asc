import { Button } from "@/components/LandingPage/Button";
import { CircleAlert } from "lucide-react";
import { useConnect } from "../providers/ConnectProvider";

const ConnectFail = () => {
  const { setConnectStatus, errorMessage, setErrorMessage } = useConnect();

  const handleTryAgain = () => {
    setConnectStatus("connecting");
    setErrorMessage("");
  };

  return (
    <div className=" flex flex-col gap-4">
      <div className="flex flex-col items-start gap-2 p-4 bg-red-700/20 border border-red-900 rounded-md">
        <div className=" flex items-center gap-2">
          <CircleAlert />
          <h2 className="text-md text-red-200">Connection failed</h2>
        </div>
        <p className="text-xs text-red-200/80 text-left">
          Unable to automatically connect to the extension. Please try again
        </p>
        {errorMessage && (
          <p className="text-xs text-red-300/90 text-left">
            Error details: {errorMessage}
          </p>
        )}
      </div>

      <Button variant="secondary" onClick={handleTryAgain}>
        Try again
      </Button>
    </div>
  );
};

export default ConnectFail;
