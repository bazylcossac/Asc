"use client";

import { useCallback, useEffect, useState } from "react";
import type { AccountSession } from "@asc/auth/management";
import {
  listAccountSessions,
  revokeAccountSession,
  revokeOtherAccountSessions,
} from "@/actions/account";

export default function SettingsSessions() {
  const [sessions, setSessions] = useState<AccountSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const result = await listAccountSessions();
    if (result.ok) {
      setSessions(result.sessions);
      setError("");
    } else setError(result.error);
    setLoading(false);
  }, []);
  useEffect(() => {
    let active = true;
    void listAccountSessions()
      .then((result) => {
        if (!active) return;
        if (result.ok) setSessions(result.sessions);
        else setError(result.error);
        setLoading(false);
      })
      .catch(() => {
        if (active) {
          setError("Could not load sessions.");
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  async function revoke(target?: AccountSession) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = target
        ? await revokeAccountSession({ kind: target.kind, id: target.id })
        : await revokeOtherAccountSessions();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (target?.current) {
        window.location.replace("/login");
        return;
      }
      await load();
    } catch {
      setError("Could not revoke sessions. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      id="sessions"
      className="rounded-xl border border-gray-800 p-5 space-y-4"
    >
      <h2 className="text-lg font-semibold">Sessions and devices</h2>
      <p className="text-sm text-gray-400">
        Each browser, extension and desktop app has its own session.
        Disconnecting one does not sign out your other devices.
      </p>
      {loading && <p role="status">Checking active sessions…</p>}
      {error && (
        <p role="alert" className="text-red-400">
          {error}
        </p>
      )}
      {!loading && !error && sessions.length === 0 && (
        <p>No active sessions.</p>
      )}
      <ul className="space-y-3">
        {sessions.map((session) => (
          <li
            key={`${session.kind}:${session.id}`}
            className="flex flex-wrap justify-between gap-3 rounded-lg border border-gray-800 p-3"
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {session.kind === "website"
                  ? "Website"
                  : session.label.startsWith("Asc Desktop")
                    ? "Desktop app"
                    : "Extension"}
                {session.current ? " · this browser" : ""}
              </p>
              <p className="text-sm break-words text-gray-400">
                {session.label}
              </p>
              <p className="text-xs text-gray-400">
                Last active: {new Date(session.lastSeenAt).toLocaleString()} ·
                Expires: {new Date(session.expiresAt).toLocaleDateString()}
              </p>
            </div>
            <button
              disabled={busy}
              onClick={() => void revoke(session)}
              className="rounded-lg border border-red-900 px-3 py-2 text-sm text-red-300 disabled:opacity-50"
            >
              Disconnect
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <button
          disabled={busy || loading}
          onClick={() =>
            void load().catch(() => setError("Could not refresh sessions."))
          }
          className="rounded-lg border px-3 py-2 disabled:opacity-50"
        >
          Refresh
        </button>
        <button
          disabled={busy || loading}
          onClick={() => void revoke()}
          className="rounded-lg border border-red-900 px-3 py-2 text-red-300 disabled:opacity-50"
        >
          Disconnect all extensions and other browsers
        </button>
      </div>
      <p className="text-xs text-gray-400">
        The last-activity timestamp can be delayed by up to five minutes. The
        bulk action keeps this website session signed in.
      </p>
    </section>
  );
}
