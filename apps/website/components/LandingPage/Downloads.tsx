import { useState, useSyncExternalStore } from "react";
import * as Select from "@radix-ui/react-select";
import { ArrowDownToLine, Check, ChevronDown } from "lucide-react";
import { useLanguage } from "@/lang/LanguageProvider";
import styles from "./landing.module.css";

const systems = ["Windows", "macOS", "Linux"] as const;
type Platform = (typeof systems)[number];
export type Downloads = Record<
  Platform,
  { label: string; href: string | null }[]
>;

function detectPlatform(): Platform {
  const agent = navigator.userAgent;
  if (/Macintosh|iPad|iPhone/i.test(agent)) return "macOS";
  if (/Linux/i.test(agent) && !/Android/i.test(agent)) return "Linux";
  return "Windows";
}

const subscribe = () => () => {};

function PlatformIcon({ system }: { system: Platform }) {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="currentColor"
    >
      {system === "Windows" && (
        <path d="M2 2h9v9H2zm11 0h9v9h-9zM2 13h9v9H2zm11 0h9v9h-9z" />
      )}
      {system === "macOS" && (
        <path d="M16.8 1c.1 2.7-2 5.2-4.7 5.1C12 3.7 14.3 1.1 16.8 1ZM20.9 8.6c-3.6 2.2-3.4 7.3.6 9-1 2.5-2.8 5.5-5 5.4-1.6 0-2.1-1-4.2-1-1.8 0-2.8 1.1-4.2 1-2.8 0-6-5.8-6-10.2 0-4.2 2.7-6.5 5.8-6.5 1.6 0 3 1.1 4.2 1.1 1.2 0 3-1.3 4.7-1.2 1.8.1 3.1.8 4.1 2.4Z" />
      )}
      {system === "Linux" && (
        <path
          fillRule="evenodd"
          d="M12 1c-4 0-4.6 3.7-4.6 6.4 0 3.1-5.5 7.2-4 11.1L2 21q4 2.6 8.3.6h3.4Q18 23.6 22 21l-1.4-2.5C22 14.6 17 10.9 17 7.2 17 3.6 15.6 1 12 1Zm-2.2 4a1.2 1.8 0 1 0 .1 0Zm4.3 0a1.2 1.8 0 1 0 .1 0ZM9.4 9 12 7.9 14.8 9 12 10.5Zm.1 2q2.5 1.7 5 0c1.7 2.4 3.4 5.8 1.6 7.9q-4 2.4-8.2 0c-1.7-2.1-.1-5.5 1.6-7.9Z"
        />
      )}
    </svg>
  );
}

export function DownloadPicker({ downloads }: { downloads: Downloads }) {
  const { t } = useLanguage();
  const detected = useSyncExternalStore(
    subscribe,
    detectPlatform,
    () => "Windows" as const,
  );
  const [selection, select] = useState<Platform>();
  const system = selection ?? detected;
  const [choices, setChoices] = useState<Partial<Record<Platform, string>>>({});
  const variants = downloads[system];
  const build =
    variants.find(({ label }) => label === choices[system]) ??
    variants.find(({ href }) => href) ??
    variants[0];
  const pickerLabel = system === "macOS" ? t("Mac processor") : t("Linux package");
  const unavailable = t("{system} build unavailable", { system });

  return (
    <section className={styles.downloads} aria-label={t("Download Asc")}>
      <div className={styles.tabs} role="group" aria-label={t("Operating system")}>
        <span
          style={{ transform: `translateX(${systems.indexOf(system) * 100}%)` }}
        />
        {systems.map((os) => (
          <button
            key={os}
            aria-pressed={system === os}
            onClick={() => select(os)}
          >
            <PlatformIcon system={os} />
            {os}
          </button>
        ))}
      </div>
      <div className={styles.action}>
        {build.href && (
          <a href={build.href} download={build.href.startsWith("/downloads/")}>
            <ArrowDownToLine size={20} /> {t("Download for {system}", { system })}
          </a>
        )}
        {!build.href && variants.length === 1 && <span>{unavailable}</span>}
        {variants.length > 1 && (
          <Select.Root
            key={system}
            value={build.label}
            onValueChange={(label) =>
              setChoices({ ...choices, [system]: label })
            }
          >
            <Select.Trigger
              className={styles.variantTrigger}
              aria-label={pickerLabel}
              aria-describedby="build-details"
            >
              {!build.href && <span>{unavailable}</span>}
              <Select.Icon className={styles.chevron}>
                <ChevronDown size={18} />
              </Select.Icon>
            </Select.Trigger>
            <Select.Content
              position="popper"
              align="end"
              sideOffset={8}
              collisionPadding={{ top: 12, right: 12, bottom: 64, left: 12 }}
              className={styles.variantMenu}
              aria-label={pickerLabel}
            >
              <Select.Viewport>
                {variants.map(({ label, href }) => (
                  <Select.Item
                    key={label}
                    value={label}
                    className={styles.variant}
                  >
                    <Select.ItemIndicator className={styles.check}>
                      <Check size={16} strokeWidth={2.5} />
                    </Select.ItemIndicator>
                    <Select.ItemText>{label}</Select.ItemText>
                    {!href && (
                      <span className={styles.status}>{t("Unavailable")}</span>
                    )}
                  </Select.Item>
                ))}
              </Select.Viewport>
            </Select.Content>
          </Select.Root>
        )}
      </div>
      <p key={system} id="build-details" aria-live="polite">
        {!build.href && <span className="sr-only">{unavailable}. </span>}
        {build.label}
        {system === "macOS"
          ? " · macOS 13+"
          : system === "Linux"
            ? " · x64"
            : " · .exe"}
      </p>
    </section>
  );
}
