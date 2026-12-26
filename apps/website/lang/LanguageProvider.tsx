"use client";

import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import { translator } from "../../desktop/ui/i18n.js";
import type { Words } from "./index";

const Language = createContext<{ language: string; words: Words }>({
  language: "en",
  words: {},
});

export default function LanguageProvider({
  language,
  words,
  children,
}: {
  language: string;
  words: Words;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ language, words }), [language, words]);
  // The document around this is the same for every language, so it is prepared in advance.
  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : language;
  }, [language]);
  return <Language.Provider value={value}>{children}</Language.Provider>;
}

/** `t` translates a text. `rich` puts elements in the place of each `{name}` in it. */
export function useLanguage() {
  const { language, words } = useContext(Language);
  return useMemo(() => {
    const t: (text: string, values?: Record<string, unknown>) => string =
      translator(words, language);
    const rich = (text: string, nodes: Record<string, ReactNode>) =>
      t(text)
        .split(/(\{\w+\})/)
        .map((part, index) => (
          <Fragment key={index}>
            {/^\{\w+\}$/.test(part) ? nodes[part.slice(1, -1)] : part}
          </Fragment>
        ));
    return { language, t, rich };
  }, [language, words]);
}

/** A translated text in a server component. */
export function T({ children }: { children: string }) {
  return useLanguage().t(children);
}
