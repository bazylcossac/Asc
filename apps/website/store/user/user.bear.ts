import { create } from "zustand";
import { SettingsType } from ".";

type InitValues = {
  settings: {
    keybindings: {
      extension: string;
      popup: string;
    };
  };
};

type UserActions = {
  setSettings: (settings: SettingsType) => void;
};

type UserStore = InitValues & UserActions;

const initValues = {
  settings: {
    keybindings: {
      extension: "",
      popup: "",
    },
  },
} satisfies InitValues;

const useUserStore = create<UserStore>((set) => ({
  ...initValues,
  setSettings: (settings) => set(() => ({ settings })),
}));

export default useUserStore;
