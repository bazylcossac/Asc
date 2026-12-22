"use client";

export default function SettingsKeybindings() {
  return (
    <section className="rounded-md bg-neutral-900 p-3 space-y-3">
      <h2 className="font-semibold">Default extension shortcuts</h2>
      <p>
        Select an area: <kbd>Alt + V</kbd>
      </p>
      <p>
        Open settings: <kbd>Alt + Enter</kbd>
      </p>
      <p className="text-sm text-muted-foreground">
        These shortcuts are currently fixed. Manage your account on the private
        connection page of the extension.
      </p>
    </section>
  );
}
