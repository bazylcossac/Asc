import AuthScreen from "@/components/AuthScreen/AuthScreen";
import { readLanguage } from "@/lang";
import { legalContact, OPERATOR, readLegal, type LegalName } from "@/legal";
import styles from "./legal.module.css";

function Paragraph({ text }: { text: string }) {
  const [before, after] = text.split("{operator}");
  if (after === undefined) return <p>{text}</p>;
  return (
    <p>
      {before}
      <a href={OPERATOR.href}>{OPERATOR.label}</a>
      {after}
    </p>
  );
}

export default async function LegalPage({ name }: { name: LegalName }) {
  const { language, legal } = readLegal(name, (await readLanguage()).language);
  const contact = legalContact();
  return (
    <AuthScreen>
      <article className={styles.text} lang={language}>
        <h1>{legal.title}</h1>
        <p>{legal.updated}</p>
        {legal.sections.map(({ heading, text }) => (
          <section key={heading}>
            <h2>{heading}</h2>
            {text.map((paragraph) => (
              <Paragraph key={paragraph} text={paragraph} />
            ))}
          </section>
        ))}
        <p>
          {legal.contact} <a href={contact.href}>{contact.label}</a>
        </p>
      </article>
    </AuthScreen>
  );
}
