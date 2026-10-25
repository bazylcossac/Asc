import { PropsWithChildren } from "react";

const ConnectWrapper = ({ children }: PropsWithChildren) => {
  return (
    <>
      <h1 className="mb-3 text-3xl font-bold text-white">
        Connect to Extension
      </h1>

      <p className="mb-8 text-gray-400">
        Connect your account to the Chrome extension to start using AI Screen
        Assistant
      </p>

      {children}
    </>
  );
};

export default ConnectWrapper;
