export const OPERATING_SYSTEMS = {
  MACOS: "macos",
  WINDOWS: "windows",
};

export const DEFAULT_KEYBINDINGS = {
  extension: {
    [OPERATING_SYSTEMS.MACOS]: "Alt + Enter",
    [OPERATING_SYSTEMS.WINDOWS]: "Alt + Enter",
  },
  popup: {
    [OPERATING_SYSTEMS.MACOS]: "Alt + V",
    [OPERATING_SYSTEMS.WINDOWS]: "Alt + V",
  },
};
