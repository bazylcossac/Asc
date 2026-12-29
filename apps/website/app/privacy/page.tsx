import LegalPage from "@/components/LegalPage/LegalPage";
import { readTranslator } from "@/lang";

export async function generateMetadata() {
  const t = await readTranslator();
  return { title: `${t("Privacy Policy")} · Asc` };
}

export default function Privacy() {
  return <LegalPage name="privacy" />;
}
