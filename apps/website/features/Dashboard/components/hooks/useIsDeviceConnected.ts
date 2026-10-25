import { useQuery } from "@tanstack/react-query";

const getIsDeviceConnected = async (
  userId: string,
  deviceId: string,
): Promise<{ connected: boolean }> => {
  if (!userId || !deviceId) {
    return { connected: false };
  }

  const response = await fetch(
    `${process.env.NEXT_PUBLIC_BASE_PROXY_URL}/user/isDeviceConnected?userId=${userId}&deviceId=${deviceId}`,
    { cache: "no-store" },
  );

  return await response.json();
};

export const useIsDeviceConnected = (
  userId: string,
  deviceId: string,
  isMobile: boolean,
) =>
  useQuery({
    queryKey: ["isDeviceConnected", userId, deviceId],
    queryFn: () => getIsDeviceConnected(userId, deviceId),
    enabled: Boolean(userId && deviceId && !isMobile),
    refetchOnWindowFocus: false,
    staleTime: 0,
    gcTime: 0,
  });
