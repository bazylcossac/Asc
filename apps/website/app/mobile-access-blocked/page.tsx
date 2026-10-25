import Image from "next/image";
import MobileAccessBlockedIcon from "../../assets/mobile-access-blocked.svg";

const MobileAccessBlocked = () => {
  return (
    <div className="flex items-center justify-center min-h-screen">
      <Image src={MobileAccessBlockedIcon} alt="Mobile access blocked" />
    </div>
  );
};

export default MobileAccessBlocked;
