import * as en from "./en";
import * as pl from "./pl";

export interface Legal {
  title: string;
  /** Changes with the text. */
  updated: string;
  /** `{operator}` in a text becomes the link to the operator. */
  sections: { heading: string; text: string[] }[];
  /** Stands before the link to write to. */
  contact: string;
}
export type LegalName = "terms" | "privacy";

const versions: Record<string, Record<LegalName, Legal>> = { en, pl };

/** The other languages get English, because nobody has checked a translation. */
export function readLegal(name: LegalName, language: string) {
  const found = Object.hasOwn(versions, language) ? language : "en";
  return { language: found, legal: versions[found][name] };
}

export const OPERATOR = {
  label: "linkedin.com/in/mstrojny",
  href: "https://www.linkedin.com/in/mstrojny/",
};

/** Where to write to the operator. */
export function legalContact(address = process.env.ASC_CONTACT_EMAIL?.trim()) {
  return address
    ? { label: address, href: `mailto:${address}` }
    : OPERATOR;
}
