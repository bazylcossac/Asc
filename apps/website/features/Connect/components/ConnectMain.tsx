"use client";

import { useState, useTransition } from "react";
import { authClient } from "@/utils/auth";
import { approveExtensionConnection } from "@/actions/actions";
import { getRedirectExtensionId, RpcClientError, type PairingRequest } from "@asc/contracts";
import ConnectionStatus from "./ConnectionStatus";
import { completeExtensionConnection, openExtensionConnection } from "@/utils/extension-client";

export default function ConnectMain({
  request,
  invalidRequest = false,
}: {
  request?: PairingRequest;
  invalidRequest?: boolean;
}) {
  const {
    data: session,
    isPending,
    error: sessionError,
  } = authClient.useSession();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  if (invalidRequest)
    return (
      <p role="alert">
        Invalid connection request. Start again from the Asc extension.
      </p>
    );
  if (!request) return <ConnectionStatus />;
  if (connected) return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Extension connected</h1>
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
    const returnTo = "/connect?" + new URLSearchParams({ ...request });
    return (
      <div className="space-y-4">
        <p>Sign in before authorizing this extension.</p>
        <a
          className="underline"
          href={`/login?returnTo=${encodeURIComponent(returnTo)}`}
        >
          Sign in to Asc
        </a>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Connect Asc extension</h1>
      <p>
        Connect as <strong>{session.user.email}</strong>?
      </p>
      <p className="text-sm text-muted-foreground">
        This replaces the account used by this installation. Continue only if
        you started this request in the Asc extension.
      </p>
      <button
        disabled={pending}
        className="rounded-lg bg-blue-600 px-5 py-3 disabled:opacity-50"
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
                  ? `${error.message} (${error.code}). Start again from the extension.`
                  : "Could not authorize this connection. Please try again.",
              );
            }
          })
        }
      >
        {pending ? "Authorizing…" : "Authorize connection"}
      </button>
      {error && (
        <p role="alert" className="text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
