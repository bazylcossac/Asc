import { describe, expect, mock, test } from "bun:test";
import { parseDashboardCall, parseDashboardFrame } from "@asc/contracts";
import { createDesktop, type MessagePort } from "../src/background/desktop";
import { isDashboard, type MessageSender } from "../src/background/router";

function fakePort() {
  const messages: ((message: unknown) => void)[] = [];
  const disconnects: (() => void)[] = [];
  const port = {
    postMessage: mock((message: unknown) => void message),
    disconnect: mock(() => {}),
    onMessage: { addListener: (listener) => void messages.push(listener) },
    onDisconnect: { addListener: (listener) => void disconnects.push(listener) },
  } satisfies MessagePort;
  return {
    port,
    receive: (message: unknown) => messages.forEach((listen) => listen(message)),
    drop: () => disconnects.forEach((listen) => listen()),
    sent: () => port.postMessage.mock.calls.map(([message]) => message),
  };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

async function setup({ enabled = true, granted = true, error = "" } = {}) {
  const page = fakePort();
  const native = fakePort();
  const connect = mock(() => native.port);
  const desktop = createDesktop({
    enabled: async () => true,
    dashboardEnabled: async () => enabled,
    connect: () => (granted ? connect : undefined),
    lastError: () => error,
  });
  desktop.dashboard(page.port);
  page.receive({ launch: false });
  await settled();
  return { page, native, connect, desktop };
}

describe("dashboard connection", () => {
  test("stays open for many calls and events", async () => {
    const { page, native } = await setup();
    expect(native.sent()).toEqual([
      { protocolVersion: 1, type: "dashboard", launch: false },
    ]);
    native.receive({ type: "ready", version: "0.3.1" });
    const call = { id: 1, command: "read_thread", args: { id: "x" } };
    page.receive(call);
    page.receive({ id: 2, command: "cancel_message" });
    expect(native.sent().slice(1)).toEqual([
      call,
      { id: 2, command: "cancel_message" },
    ]);
    const part = { type: "part", id: 1, text: "[]", last: true };
    native.receive(part);
    expect(page.sent()).toEqual([{ type: "ready", version: "0.3.1" }, part]);
    expect(page.port.disconnect).not.toHaveBeenCalled();
    page.drop();
    expect(native.port.disconnect).toHaveBeenCalledTimes(1);
  });

  test("never starts the host while the switch is off", async () => {
    const { page, connect } = await setup({ enabled: false });
    expect(connect).not.toHaveBeenCalled();
    expect(page.sent()).toEqual([{ type: "refused", code: "DASHBOARD_OFF" }]);
    expect(page.port.disconnect).toHaveBeenCalledTimes(1);
  });

  test("ends open pages when the user turns the switch off", async () => {
    const { page, native, desktop } = await setup();
    desktop.closeDashboards();
    expect(page.sent()).toEqual([{ type: "refused", code: "DASHBOARD_OFF" }]);
    expect(native.port.disconnect).toHaveBeenCalledTimes(1);
    native.receive({ type: "part", id: 0, text: "{}", last: true });
    expect(page.sent()).toHaveLength(1);
  });

  test("says why the app cannot be reached", async () => {
    const pending = await setup({ granted: false });
    expect(pending.page.sent()).toEqual([
      { type: "refused", code: "DESKTOP_PENDING" },
    ]);
    const missing = await setup({ error: "Native messaging host not found." });
    missing.native.drop();
    expect(missing.page.sent()).toEqual([
      { type: "refused", code: "DESKTOP_NOT_INSTALLED" },
    ]);
    const closed = await setup();
    closed.native.receive({ running: false });
    expect(closed.page.sent()).toEqual([{ type: "closed" }]);
    const old = await setup();
    old.native.receive({ type: "error", message: "Update Asc Desktop." });
    expect(old.page.sent()).toEqual([
      { type: "error", message: "Update Asc Desktop." },
    ]);
  });

  test("drops a page that asks for anything else", async () => {
    for (const command of ["install_cli", "fill_secrets", "asc_account", "asc_sign_out"]) {
      const { page, native } = await setup();
      page.receive({ id: 1, command });
      expect(native.sent()).toHaveLength(1);
      expect(page.sent()).toEqual([
        { type: "refused", code: "INVALID_REQUEST" },
      ]);
    }
    expect(parseDashboardCall({ id: 0, command: "snapshot" })).toBeUndefined();
    expect(
      parseDashboardCall({ id: 1, command: "snapshot", token: "x" }),
    ).toBeUndefined();
    expect(parseDashboardFrame({ type: "part", id: 1, text: "" })).toBeUndefined();
  });

  test("accepts only the top-level dashboard of the exact website", () => {
    const origin = "https://asc.example";
    const sender = (url: string): MessageSender => ({
      url,
      origin: new URL(url).origin,
      frameId: 0,
      tab: { id: 1, url },
    });
    expect(isDashboard(sender(`${origin}/dashboard`), origin)).toBe(true);
    expect(isDashboard(sender(`${origin}/dashboard/settings`), origin)).toBe(true);
    for (const url of [
      `${origin}/`,
      `${origin}/dashboard-ui/index.html`,
      "https://evil.example/dashboard",
      "http://asc.example/dashboard",
    ])
      expect(isDashboard(sender(url), origin)).toBe(false);
    expect(
      isDashboard({ ...sender(`${origin}/dashboard`), frameId: 2 }, origin),
    ).toBe(false);
  });
});
