"use client";

import { useEffect, useState, useTransition } from "react";
import { authClient } from "@/utils/auth";
import { approveExtensionConnection } from "@/actions/actions";
import { getRedirectExtensionId, isDesktopRedirect, RpcClientError, type PairingRequest } from "@asc/contracts";
import styles from "@/components/AuthScreen/auth.module.css";
import type { SignInProvider } from "@/utils/sign-in-methods";
import ConnectionStatus from "./ConnectionStatus";
import { completeExtensionConnection, openExtensionConnection } from "@/utils/extension-client";

export default function ConnectMain({
  request,
  invalidRequest = false,
  provider,
}: {
  request?: PairingRequest;
  invalidRequest?: boolean;
  provider?: SignInProvider;
}) {
  const {
    data: session,
    isPending,
    error: sessionError,
  } = authClient.useSession();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const desktop = isDesktopRedirect(request?.redirectUri);
  const client = desktop ? "Asc Desktop" : "the Asc extension";
  const signInUrl = request
    ? `/login?returnTo=${encodeURIComponent("/connect?" + new URLSearchParams({ ...request }))}${provider ? `&provider=${provider}` : ""}`
    : "/login";
  const signedOut = !isPending && !sessionError && !session;
  // The user already chose to sign in inside the app or the extension, so skip the extra step.
  useEffect(() => {
    if (request && signedOut) window.location.replace(signInUrl);
  }, [request, signedOut, signInUrl]);
  if (invalidRequest)
    return (
      <p role="alert">
        Invalid connection request. Start again from Asc.
      </p>
    );
  if (!request) return <ConnectionStatus />;
  if (connected) return (
    <div className="space-y-4">
      <h1>Extension connected</h1>
      <p>You can close this tab and return to Asc in your browser.</p>
      <button className="underline" onClick={() => {
        void openExtensionConnection(getRedirectExtensionId(request.redirectUri))
          .catch(() => setError("Open the Asc toolbar icon to return to your account."));
      }}>Open extension account</button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
  if (isPending) return <p role="status">Checking your account…</p>;
  if (sessionError)
    return (
      <p role="alert">
        Sign-in could not be verified. Refresh this page to retry.
      </p>
    );
  if (!session) {
    return (
      <div className="space-y-4">
        <p>Sign in before connecting {client}.</p>
        <a
          className="underline"
          href={signInUrl}
        >
          Sign in to Asc
        </a>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <h1>{desktop ? "Sign in to Asc Desktop" : `Connect ${client}`}</h1>
      <p>
        {desktop ? "Continue as" : "Connect as"} <strong>{session.user.email}</strong>?
      </p>
      <p className="text-sm opacity-80">
        This replaces the account used by this installation. Continue only if
        you started this request in {client}.
      </p>
      <button
        disabled={pending}
        className={styles.primary}
        onClick={() =>
          startTransition(async () => {
            setError("");
            try {
              const result = await approveExtensionConnection(request);
              if (!result.ok) {
                setError(result.error);
                return;
              }
              if (request.transport === "tab") {
                await completeExtensionConnection(request, result.redirectUrl);
                setConnected(true);
                return;
              }
              const destination = new URL(result.redirectUrl);
              const expected = new URL(request.redirectUri);
              if (
                destination.origin !== expected.origin ||
                destination.pathname !== expected.pathname ||
                destination.searchParams.get("state") !== request.state
              ) {
                setError("The authorization response could not be verified.");
                return;
              }
              window.location.replace(destination.href);
            } catch (error) {
              setError(
                error instanceof RpcClientError
                  ? `${error.message} (${error.code}). Start again from Asc.`
                  : "Could not authorize this connection. Please try again.",
              );
            }
          })
        }
      >
        {pending
          ? "Authorizing…"
          : desktop
            ? "Continue to Asc Desktop"
            : "Authorize connection"}
      </button>
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
