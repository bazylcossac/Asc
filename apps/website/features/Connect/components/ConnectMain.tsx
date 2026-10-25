"use client";

import ConnectWrapper from "./ConnectWrapper";
import ConnectContent from "./ConnectContent";

const ConnectMain = () => {
  return (
    <>
      <ConnectWrapper>
        <ConnectContent />
        <p className="mt-4 text-xs text-white underline">
          Make sure the Chrome extension is installed and active
        </p>
      </ConnectWrapper>
    </>
  );
};

export default ConnectMain;
