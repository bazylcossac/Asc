import {
  createContext,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from "react";
import {
  DEFAULT_PREFERENCES,
  RPC,
  type Preferences,
  type Provider,
} from "@asc/contracts";
import { extensionRequest } from "@/lib/rpc-client";
import { useAppContext } from "./AppProvider";

type ConnectionState = "checking" | "signed_in" | "signed_out" | "unavailable";
type AccountContextType = {
  preferences: Preferences;
  chooseProvider: (provider: Provider) => void;
  connectionState: ConnectionState;
  /** The server refused the account in the middle of a chat. */
  signedOut: () => void;
  openAccount: () => void;
  accountNotice: string;
};

const AccountContext = createContext<AccountContextType | null>(null);

/** Who answers and with which account. All chats on the page share it. */
export const AccountProvider = ({ children }: PropsWithChildren) => {
  const { cards, isSettingsOpen } = useAppContext();
  const [preferences, setPreferences] =
    useState<Preferences>(DEFAULT_PREFERENCES);
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("checking");
  const [accountNotice, setAccountNotice] = useState("");
  const inUse = !!cards.length || isSettingsOpen;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let version = 0;
    const check = () => {
      const current = ++version;
      const latest = () => !signal.aborted && current === version;
      void extensionRequest(RPC.AUTH_STATUS, undefined, { signal })
        .then(({ authenticated }) => {
          if (latest())
            setConnectionState(authenticated ? "signed_in" : "signed_out");
        })
        .catch(() => {
          if (latest()) setConnectionState("unavailable");
        });
      void extensionRequest(RPC.PREFERENCES, undefined, { signal })
        .then((result) => {
          if (latest()) setPreferences(result);
        })
        .catch(() => undefined); // Keep the last known choice.
    };
    const visible = () => {
      if (!document.hidden) check();
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", visible);
    return () => {
      controller.abort();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [inUse]);

  const openAccount = () => {
    setAccountNotice("");
    void extensionRequest(RPC.OPEN_CONNECTION).catch(() =>
      setAccountNotice("Open the Asc toolbar icon to manage your account."),
    );
  };

  const chooseProvider = (provider: Provider) => {
    setAccountNotice("");
    void extensionRequest(RPC.SET_PREFERENCES, { provider })
      .then(setPreferences)
      .catch(() => setAccountNotice("Could not change the provider."));
  };

  return (
    <AccountContext.Provider
      value={{
        preferences,
        chooseProvider,
        connectionState,
        signedOut: () => setConnectionState("signed_out"),
        openAccount,
        accountNotice,
      }}
    >
      {children}
    </AccountContext.Provider>
  );
};

export const useAccount = () => {
  const context = useContext(AccountContext);
  if (!context)
    throw new Error("useAccount must be used within an AccountProvider");
  return context;
};
