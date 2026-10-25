import { DEFAULT_KEYBINDINGS } from "@/features/Dashboard/Settings/constants";
import useGetOperatingSystem from "./useGetOperatingSystem";
import useUserStore from "@/store/user/user.bear";

const useGetUserKeybindings = () => {
  const operatingSystem = useGetOperatingSystem();
  const { extension, popup } = useUserStore(
    (state) => state.settings.keybindings,
  );

  return {
    extension: extension || DEFAULT_KEYBINDINGS.extension[operatingSystem],
    popup: popup || DEFAULT_KEYBINDINGS.popup[operatingSystem],
  };
};

export default useGetUserKeybindings;
