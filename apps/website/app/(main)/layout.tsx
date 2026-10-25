"use client";

import { PropsWithChildren } from "react";

const MainLayout = ({ children }: PropsWithChildren) => {
  // const { shouldConnect, isCheckingConnection } = useCheckIfConnectionNeeded();
  // const router = useRouter();
  // const pathname = usePathname();
  // const isMobile = useIsMobile();
  // console.log("isMobile", isMobile);

  // const isOnConnectPage = pathname === "/connect";
  // const isOnDashboardPage = pathname.startsWith("/dashboard");

  // useEffect(() => {
  //   if (isCheckingConnection && !isMobile) return;

  // if (isMobile) {
  //     router.push("/mobile-access-blocked");
  //     return;
  //   }
  //   if (!isMobile && shouldConnect && !isOnConnectPage) {
  //     router.push("/connect");
  //   } else if (!isMobile && !shouldConnect && !isOnDashboardPage) {
  //     router.push("/dashboard");
  //   }
  // }, [
  //   isCheckingConnection,
  //   shouldConnect,
  //   pathname,
  //   router,
  //   isOnConnectPage,
  //   isOnDashboardPage,
  //   isMobile,
  // ]);

  // const isReady = useMemo(() => {
  //   if (isCheckingConnection) return false;

  //   return (
  //     (shouldConnect && isOnConnectPage) ||
  //     (!shouldConnect && isOnDashboardPage)
  //   );
  // }, [isCheckingConnection, shouldConnect, isOnConnectPage, isOnDashboardPage]);

  // if (!isReady) {
  //   return (
  //     <div className="flex items-center justify-center h-screen overflow-hidden">
  //       <Loader2 size={35} className="animate-spin" />
  //     </div>
  //   );
  // }

  return <div className="bg-card">{children}</div>;
};

export default MainLayout;
