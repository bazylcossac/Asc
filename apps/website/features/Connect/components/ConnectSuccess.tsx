import { BadgeCheck } from "lucide-react";
import { useEffect } from "react";
import { useConnect } from "../providers/ConnectProvider";
import { authClient } from "@/utils/auth";
import { useRouter } from "next/navigation";

const ConnectSuccess = () => {
  const { connectStatus, userDeviceId } = useConnect();
  const { data } = authClient.useSession();
  const router = useRouter();

  useEffect(() => {
    const successMessage = async () => {
      if (connectStatus === "success" && userDeviceId) {
        console.log("Marking device as connected:", userDeviceId);
        console.log(
          "Sending userId to mark device as connected:",
          data?.user?.id
        );
        try {
          const response = await fetch(
            `${process.env.NEXT_PUBLIC_BASE_PROXY_URL}/user/markDeviceAsConnected`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                userId: data?.user?.id,
                deviceId: userDeviceId,
              }),
            }
          );

          if (!response.ok) {
            console.error("Failed to mark device as connected");
            return;
          }

          setTimeout(() => {
            router.push("/dashboard");
          }, 1500);
        } catch (error) {
          console.error("Error marking device as connected:", error);
        }
      }
    };

    successMessage();
  }, [connectStatus, data, userDeviceId, router]);

  return (
    <div className="flex items-center justify-center flex-col">
      <div className="p-4 rounded-full bg-green-800/20 border-2 border-green-500 flex mb-4">
        <BadgeCheck className="text-green-500" size={40} />
      </div>

      <div className="space-y-2">
        <h2 className="text-lg text-green-200 font-semibold">
          Extension Connected!
        </h2>
        <p className="text-white/30 text-xs">
          Your AI Screen Assistant is ready to use
        </p>
      </div>
    </div>
  );
};

export default ConnectSuccess;
