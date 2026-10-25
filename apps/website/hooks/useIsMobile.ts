const MOBILE_REGEX =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i;

const TABLET_REGEX = /iPad|Android(?!.*Mobile)/i;

const useIsMobile = () => {
  if (typeof window === "undefined") return false;

  const userAgent =
    navigator.userAgent || navigator.vendor || (window as Window & { opera?: string }).opera || "";

  const isMobile = MOBILE_REGEX.test(userAgent);
  const isTablet = TABLET_REGEX.test(userAgent);
  const hasTouchPoints = navigator.maxTouchPoints > 0;

  return isMobile || isTablet || hasTouchPoints;
};

export default useIsMobile;
