"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState, type CSSProperties } from "react";
import { Pause, Play, RefreshCw, X } from "lucide-react";
import meadow from "../../../desktop/ui/icons/meadow.png";
import aurora from "../../../desktop/ui/icons/aurora.png";
import sunset from "../../../desktop/ui/icons/sunset.png";
import coast from "../../../desktop/ui/icons/coast.png";
import sakura from "../../../desktop/ui/icons/sakura.png";
import canyon from "../../../desktop/ui/icons/canyon.png";
import glacier from "../../../desktop/ui/icons/glacier.png";
import fireflies from "../../../desktop/ui/icons/fireflies.png";
import LanguagePicker from "@/components/LanguagePicker";
import Wordmark from "@/components/Wordmark";
import { useLanguage } from "@/lang/LanguageProvider";
import { DownloadPicker, type Downloads } from "./Downloads";
import styles from "./landing.module.css";

const themes = [
  { name: "Meadow", icon: meadow, accent: "#c5f8d6", ink: "#042b24" },
  { name: "Aurora", icon: aurora, accent: "#e1caff", ink: "#21153e" },
  { name: "Sunset", icon: sunset, accent: "#ffc18c", ink: "#420f27" },
  { name: "Coast", icon: coast, accent: "#a6f8ef", ink: "#032749" },
  { name: "Sakura", icon: sakura, accent: "#ffc8e6", ink: "#3a102c" },
  { name: "Canyon", icon: canyon, accent: "#ffda89", ink: "#47121c" },
  { name: "Glacier", icon: glacier, accent: "#c7e9ff", ink: "#11294b" },
  { name: "Fireflies", icon: fireflies, accent: "#bdfaed", ink: "#052630" },
];

function Help() {
  const { t, rich } = useLanguage();
  const code = (
    <a href="https://github.com/bazylcossac/Asc">{t("The source code")}</a>
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const [faq, setFaq] = useState(false);
  function open(showFaq: boolean) {
    setFaq(showFaq);
    dialog.current?.showModal();
  }
  return (
    <>
      <button onClick={() => open(false)}>{t("How it works")}</button>
      <button onClick={() => open(true)}>FAQ</button>
      <dialog
        ref={dialog}
        className={styles.help}
        aria-labelledby="help-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <article>
          <button aria-label={t("Close")} onClick={() => dialog.current?.close()}>
            <X size={20} />
          </button>
          <h2 id="help-title">{faq ? "FAQ" : t("How it works")}</h2>
          {faq ? (
            <>
              <h3>{t("What do I need?")}</h3>
              <p>
                {t(
                  "Asc works with the Codex or Claude Code account you already have. Connect it in the app under Settings → Models and limits. Asc can also install the official CLI there.",
                )}
              </p>
              <h3>{t("What does Asc send?")}</h3>
              <p>
                {t(
                  "Your messages, screenshots and files go to OpenAI or Anthropic through Codex or Claude Code, under your own account. To suggest questions, Asc also sends a new screenshot as soon as you attach it, and a part of a reply. You can turn this off in the settings. Your conversations are saved on this device.",
                )}
              </p>
              <h3>{t("Why does my system warn me?")}</h3>
              <p>
                {rich(
                  "Asc has no Apple or Microsoft certificate yet. On Windows, choose More info → Run anyway. On macOS, close the warning and choose System Settings → Privacy & Security → Open Anyway. {code} is public.",
                  { code },
                )}
              </p>
              <h3>{t("Can I change my app icon?")}</h3>
              <p>
                {t(
                  "Choose an icon in Asc’s settings. Click the Asc icon on this page to cycle through all eight landscapes.",
                )}
              </p>
            </>
          ) : (
            <>
              <h3>{t("1. Open Asc")}</h3>
              <p>
                {t(
                  "Install Asc and connect Codex or Claude Code. Look for Asc in your system tray or menu bar.",
                )}
              </p>
              <h3>{t("2. Select a region")}</h3>
              <p>
                {t(
                  "Hold Ctrl (⌘ on Mac) for a second or press Ctrl + Shift + 9 (⌘ + Shift + 9 on Mac). Drag over the part of your screen you want to ask about.",
                )}
              </p>
              <h3>{t("3. Ask a question")}</h3>
              <p>
                {t(
                  "Check the screenshot, type your question and send it. You can ask follow-ups in the same conversation.",
                )}
              </p>
            </>
          )}
          <p className={styles.legal}>
            <Link href="/terms" prefetch={false}>{t("Terms of Service")}</Link>
            <Link href="/privacy" prefetch={false}>{t("Privacy Policy")}</Link>
          </p>
        </article>
      </dialog>
    </>
  );
}

export default function LandingPage({ downloads }: { downloads: Downloads }) {
  const { t, rich } = useLanguage();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const theme = themes[index];

  return (
    <div
      className={styles.page}
      data-paused={paused}
      data-theme={theme.name}
      style={{ "--accent": theme.accent, "--ink": theme.ink } as CSSProperties}
    >
      <div className={styles.scenery} aria-hidden="true">
        {themes.map(({ name }, i) => (
          <picture key={name}>
            <source
              media="(max-aspect-ratio: 4/5)"
              srcSet={`/scenes/portrait/${name.toLowerCase()}.webp`}
            />
            <Image
              src={`/scenes/${name.toLowerCase()}.webp`}
              alt=""
              fill
              unoptimized
              fetchPriority={i === 0 ? "high" : "low"}
              data-active={index === i}
            />
          </picture>
        ))}
        <div className={styles.sky}>
          {Array.from({ length: 36 }, (_, i) => (
            <i
              key={i}
              style={{
                left: `${(i * 37 + 8) % 100}%`,
                top:
                  i < 20
                    ? `${(i * 23 + 5) % 49}%`
                    : `calc(var(--particle-start, 68%) + ${(i * 17) % 32} * var(--particle-step, 1%))`,
                animationDelay: `-${i * 1.37}s`,
                animationDuration: `${4 + (i % 6)}s`,
              }}
            />
          ))}
        </div>
      </div>
      <header className={styles.header}>
        <Wordmark />
        <nav>
          <Help />
          <LanguagePicker className={styles.language} />
        </nav>
      </header>

      <main className={styles.hero}>
        <button
          className={styles.icon}
          onClick={() => setIndex((index + 1) % themes.length)}
          aria-label={t("Change theme")}
          title={t("Change theme")}
        >
          <Image
            key={theme.name}
            src={theme.icon}
            alt="Asc"
            unoptimized
            loading="eager"
          />
          <span>
            <RefreshCw size={16} aria-hidden="true" />
          </span>
          <span className="sr-only" aria-live="polite">
            {t(theme.name)}
          </span>
        </button>
        <h1>
          {rich("Ask your {screen}", { screen: <em>{t("screen.")}</em> })}
        </h1>
        <p>{t("Capture any part of your screen and ask AI about it.")}</p>
        <DownloadPicker downloads={downloads} />
      </main>

      <button
        className={styles.pause}
        aria-label={paused ? t("Play animation") : t("Pause animation")}
        onClick={() => setPaused(!paused)}
      >
        {paused ? (
          <Play fill="currentColor" size={15} />
        ) : (
          <Pause fill="currentColor" size={15} />
        )}
      </button>
    </div>
  );
}
