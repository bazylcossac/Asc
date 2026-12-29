import LegalPage from "@/components/LegalPage/LegalPage";
import { readTranslator } from "@/lang";

export async function generateMetadata() {
  const t = await readTranslator();
  return { title: `${t("Terms of Service")} · Asc` };
}

export default function Terms() {
  return <LegalPage name="terms" />;
}
