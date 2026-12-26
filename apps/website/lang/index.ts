import "server-only";
import { cookies, headers } from "next/headers";
import { RPC_ERRORS } from "@asc/contracts";
import { pickLanguage, translator } from "../../desktop/ui/i18n.js";
import { sceneTexts } from "../../desktop/ui/scenery.js";
import { LANGUAGE_COOKIE } from "./cookie";

export type Words = Record<string, string | Record<string, string>>;

/** The website has its own texts. The scenes and some errors come from Asc Desktop. */
const dictionaries: Record<string, () => Promise<[Words, Words]>> = {
  de: async () => [(await import("./de")).default, (await import("../../desktop/ui/lang/de.js")).default],
  es: async () => [(await import("./es")).default, (await import("../../desktop/ui/lang/es.js")).default],
  fr: async () => [(await import("./fr")).default, (await import("../../desktop/ui/lang/fr.js")).default],
  ja: async () => [(await import("./ja")).default, (await import("../../desktop/ui/lang/ja.js")).default],
  pl: async () => [(await import("./pl")).default, (await import("../../desktop/ui/lang/pl.js")).default],
  zh: async () => [(await import("./zh")).default, (await import("../../desktop/ui/lang/zh.js")).default],
};
const shared = [...sceneTexts, ...Object.values(RPC_ERRORS)];

/** The choice of the user, or the first language of the browser that Asc knows. */
export async function readLanguage(): Promise<{ language: string; words: Words }> {
  const chosen = (await cookies()).get(LANGUAGE_COOKIE)?.value ?? "";
  const accepted = ((await headers()).get("accept-language") ?? "")
    .split(",")
    .map((part) => part.split(";")[0].trim());
  const language = pickLanguage([chosen, ...accepted]);
  const load = dictionaries[language];
  if (!load) return { language, words: {} };
  const [own, app] = await load();
  // The page carries its words, so it gets only what it can show.
  const picked = shared.filter((text) => text in app).map((text) => [text, app[text]]);
  return { language, words: { ...Object.fromEntries(picked), ...own } };
}

export async function readTranslator() {
  const { language, words } = await readLanguage();
  return translator(words, language);
}
