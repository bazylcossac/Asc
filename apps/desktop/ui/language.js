// Runs before the page is read, so its texts never show in another language first.
{
  // The same list as in i18n.js. The tags after the codes choose the right letters for Japanese and Chinese.
  const tags = { en: "en", de: "de", es: "es", fr: "fr", pl: "pl", ja: "ja", zh: "zh-CN" };
  const code = [localStorage.getItem("language") || "", ...navigator.languages]
    .map((tag) => tag.toLowerCase().split("-")[0]).find((name) => Object.hasOwn(tags, name)) || "en";
  document.documentElement.lang = tags[code];
  if (code !== "en") {
    document.documentElement.dataset.translating = "";
    // Modules run in the order of the page, so the texts are there before the first script needs them.
    document.write(`<script type="module" src="lang/${code}.js"></script>`);
  }
}
