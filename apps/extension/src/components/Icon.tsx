import symbols from "virtual:asc-icons";

const LINK = `<symbol id="i-link" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></symbol>`;

/** Every icon refers to one of these, so they must be in the same shadow root. */
export function Symbols() {
  return (
    <svg
      width="0"
      height="0"
      aria-hidden="true"
      style={{ position: "absolute" }}
      dangerouslySetInnerHTML={{ __html: symbols + LINK }}
    />
  );
}

export function Icon({
  name,
  className = "icon",
}: {
  name: string;
  className?: string;
}) {
  return (
    <svg className={className} aria-hidden="true">
      <use href={`#i-${name}`} />
    </svg>
  );
}

export function Brand() {
  return (
    <svg className="brand" viewBox="0 0 224 108" aria-hidden="true">
      <use href="#i-asc" />
    </svg>
  );
}

export function IconButton({
  icon,
  label,
  ...button
}: { icon: string; label: string } & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={label}
      {...button}
    >
      <Icon name={icon} />
    </button>
  );
}
