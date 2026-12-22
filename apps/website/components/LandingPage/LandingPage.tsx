"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState, type CSSProperties } from "react";
import { ArrowUpRight, Pause, Play, RefreshCw, X } from "lucide-react";
import meadow from "../../../desktop/ui/icons/meadow.png";
import aurora from "../../../desktop/ui/icons/aurora.png";
import sunset from "../../../desktop/ui/icons/sunset.png";
import coast from "../../../desktop/ui/icons/coast.png";
import sakura from "../../../desktop/ui/icons/sakura.png";
import canyon from "../../../desktop/ui/icons/canyon.png";
import glacier from "../../../desktop/ui/icons/glacier.png";
import fireflies from "../../../desktop/ui/icons/fireflies.png";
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

function Wordmark() {
  return (
    <svg
      role="img"
      aria-label="Asc"
      width="70"
      height="34"
      viewBox="0 0 224 108"
    >
      <path
        fill="currentColor"
        d="M1 100 37 5Q39 0 44 0H60Q65 0 67 5L102 100Q104 106 99 106H83Q80 106 78 101L70 79H32L24 101Q23 106 18 106H5Q-1 106 1 100ZM39 60H64L52 22Z"
        fillRule="evenodd"
      />
      <path
        fill="var(--accent)"
        d="M105 102 98 83Q99 75 104 79C128 98 144 87 138 78C134 72 115 73 102 64C87 54 90 23 119 22C140 20 151 38 169 29C194 13 232 26 220 46Q217 52 214 48C197 33 175 42 175 65C175 89 199 95 215 80Q219 76 222 85C233 107 179 122 159 88Q148 66 160 45C148 49 132 34 119 41C111 46 115 52 131 55C154 60 158 70 157 84Q153 117 105 102Z"
      />
    </svg>
  );
}

function Help() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [faq, setFaq] = useState(false);
  function open(showFaq: boolean) {
    setFaq(showFaq);
    dialog.current?.showModal();
  }
  return (
    <>
      <button onClick={() => open(false)}>How it works</button>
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
          <button aria-label="Close" onClick={() => dialog.current?.close()}>
            <X size={20} />
          </button>
          <h2 id="help-title">{faq ? "FAQ" : "How it works"}</h2>
          {faq ? (
            <>
              <h3>What do I need?</h3>
              <p>
                Asc Desktop uses Codex. Install the{" "}
                <a href="https://developers.openai.com/codex/cli/">Codex CLI</a>{" "}
                and sign in with your ChatGPT account before asking a question.
              </p>
              <h3>What does Asc send?</h3>
              <p>
                When you send a message, Codex sends your text and attached
                images to OpenAI. Asc stores your conversations on this device.
              </p>
              <h3>Can I change my app icon?</h3>
              <p>
                Choose an icon in Asc’s settings. Click the Asc icon on this
                page to cycle through all eight landscapes.
              </p>
            </>
          ) : (
            <>
              <h3>1. Open Asc</h3>
              <p>
                Install Asc and sign in to the{" "}
                <a href="https://developers.openai.com/codex/cli/">Codex CLI</a>
                . Look for Asc in your system tray or menu bar.
              </p>
              <h3>2. Select a region</h3>
              <p>
                Press Ctrl + Shift + 9 (⌘ + Shift + 9 on Mac) or start a capture
                from the menu. Drag over the part of your screen you want to ask
                about.
              </p>
              <h3>3. Ask a question</h3>
              <p>
                Check the screenshot, type your question and send it. You can
                ask follow-ups in the same conversation.
              </p>
            </>
          )}
        </article>
      </dialog>
    </>
  );
}

export default function LandingPage({ downloads }: { downloads: Downloads }) {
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
          <Link href="/dashboard" prefetch={false}>
            Dashboard <ArrowUpRight size={16} />
          </Link>
        </nav>
      </header>

      <main className={styles.hero}>
        <button
          className={styles.icon}
          onClick={() => setIndex((index + 1) % themes.length)}
          aria-label="Change theme"
          title="Change theme"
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
            {theme.name}
          </span>
        </button>
        <h1>
          Ask your <em>screen.</em>
        </h1>
        <p>Capture any part of your screen and ask AI about it.</p>
        <DownloadPicker downloads={downloads} />
      </main>

      <button
        className={styles.pause}
        aria-label={paused ? "Play animation" : "Pause animation"}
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
