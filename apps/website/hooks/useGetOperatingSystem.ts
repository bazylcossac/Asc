const useGetOperatingSystem = () => {
  return navigator.platform.toLowerCase().includes("mac") ? "macos" : "windows";
};

export default useGetOperatingSystem;
