import type { Legal } from "./index";

export const privacy: Legal = {
  title: "Privacy Policy",
  updated: "Last changed on December 28, 2026",
  sections: [
    {
      heading: "Who runs Asc",
      text: [
        "The operator of Asc decides how the data of your Asc account is used: {operator}.",
        "Asc consists of this website, Asc Desktop, the browser extension and the connector for the dashboard.",
      ],
    },
    {
      heading: "What stays on your computer",
      text: [
        "Your conversations, screenshots and copies of the files you attach are saved on your computer. They are not sent to the Asc server and they are not encrypted, so anyone who can open your files can read them.",
        "They stay there until you delete the thread. In Asc Desktop you can also have old threads deleted automatically. Codex and Claude Code keep their own copies of conversations, which Asc does not delete.",
      ],
    },
    {
      heading: "What goes to the AI provider",
      text: [
        "Asc passes your message, the attached images, the content and names of the attached files and the conversation to Codex or Claude Code on your computer. These programs send them to OpenAI or Anthropic under your own account and the terms you have with that provider.",
        "While question suggestions are on, a new screenshot goes to the provider as soon as you attach it to a new thread, before you send a message. You can turn suggestions off in the settings.",
        "After a reply in Asc Desktop, a part of your last question and of the reply goes to the same provider once more, so a small model can suggest your next question. Screenshots are not part of it. You can turn this off separately in the settings of Asc Desktop.",
        "When you allow access to your computer in a thread, the model can also read the files and pages it needs for the answer.",
      ],
    },
    {
      heading: "What your account stores",
      text: [
        "An Asc account is optional in Asc Desktop. When you sign in with Google or GitHub, Asc receives your name, email address, picture and the number of your account there. The access keys of that provider are stored encrypted.",
        "For each sign-in Asc stores the time, the IP address and the name of the browser. For each connected app it stores its name and when it was last used.",
        "Your account also keeps your settings: theme, default and favorite models, question suggestions and where chats open.",
      ],
    },
    {
      heading: "Why and on what basis",
      text: [
        "Asc uses this data to sign you in, to connect your apps and to keep your settings the same on every computer. This is needed for the service you asked for.",
        "IP addresses and sign-in records also protect accounts from misuse and limit the number of requests. This is a legitimate interest of the operator.",
        "Asc does not sell data, does not show advertisements and does not use analytics.",
      ],
    },
    {
      heading: "Who else receives data",
      text: [
        "The website runs on Vercel and the account data is in a PostgreSQL database of a hosting provider. Google or GitHub takes part when you sign in. They can process data outside the European Economic Area.",
        "Asc Desktop asks GitHub about new versions and downloads them from there, so GitHub sees your IP address.",
        "Dictation on macOS uses the speech recognition of Apple. When macOS cannot recognize your language offline, Apple receives the sound.",
      ],
    },
    {
      heading: "How long it is kept",
      text: [
        "A sign-in on the website expires after 7 days without use, and a connected app after 30 days. Records of expired sign-ins are deleted during later cleanups.",
        "The rest of the account data stays until you delete the account. You do that in the dashboard, under Settings → Account and data. The conversations on your computer stay.",
      ],
    },
    {
      heading: "Cookies",
      text: [
        "The website uses cookies only to keep you signed in, to protect the sign-in and to remember the language you picked. The dashboard also keeps its settings and the key of the connector in your browser.",
      ],
    },
    {
      heading: "Your rights",
      text: [
        "You can ask for a copy of your data, its correction, deletion or transfer, and you can object to its use or ask to limit it. You can also complain to the data protection authority of your country. In Poland it is the President of the Personal Data Protection Office (UODO).",
      ],
    },
  ],
  contact: "Questions and requests about your data:",
};

export const terms: Legal = {
  title: "Terms of Service",
  updated: "Last changed on December 27, 2026",
  sections: [
    {
      heading: "What Asc is",
      text: [
        "Asc lets you select a part of your screen and ask an AI model about it. It is free of charge. Its operator: {operator}. By using an Asc account you accept these terms.",
      ],
    },
    {
      heading: "What you need",
      text: [
        "Asc works with Codex or Claude Code installed on your computer and with your own account at OpenAI or Anthropic. Their terms, limits and prices apply to every question you ask.",
        "You sign in to Asc with Google or GitHub. Keep that account safe, because it opens your Asc account too.",
      ],
    },
    {
      heading: "How to use it",
      text: [
        "Capture and send only what you are allowed to share with the AI provider. Take care with passwords, other people's data and confidential documents.",
        "Do not use Asc to break the law, to attack its servers or accounts, or to get around its limits.",
      ],
    },
    {
      heading: "Answers and actions of the model",
      text: [
        "AI models make mistakes. Check an answer before you rely on it, above all in matters of health, law, money and safety.",
        "When you let a model act on your computer, you decide what it may run. Read a request before you allow it.",
      ],
    },
    {
      heading: "The code",
      text: [
        "The code of Asc is available under the MIT license, which describes what you may do with it. These terms concern the website and the Asc account.",
      ],
    },
    {
      heading: "Availability and liability",
      text: [
        "Asc is provided as it is. It can change, stop for a time or end, and there is no promise that it will always work.",
        "As far as the law allows, the operator is not liable for damage caused by the use of Asc. This does not limit the rights that the law gives to consumers.",
      ],
    },
    {
      heading: "Ending and changes",
      text: [
        "You can delete your account at any time in the dashboard, under Settings → Account and data. An account that breaks these terms can be blocked.",
        "When these terms change, the new text and its date appear on this page.",
      ],
    },
  ],
  contact: "Questions and complaints:",
};
