"use client";

import ConnectionStatus from "@/features/Connect/components/ConnectionStatus";

export default function SettingsCheckConnect() {
  return (
    <section className="rounded-md bg-neutral-900 p-3">
      <h2 className="font-semibold mb-3">Extension installation</h2>
      <ConnectionStatus />
    </section>
  );
}
