/** The page has no fonts of KaTeX, and @font-face does nothing in a shadow root, so the document gets them. */
export function addMathFonts(css: string) {
  const face =
    /font-family:"?(\w+)"?;font-style:(\w+);font-weight:(\d+);src:url\((fonts\/[\w-]+\.woff2)\)/g;
  for (const [, family, style, weight, file] of css.matchAll(face)) {
    const source = `url("${chrome.runtime.getURL(file)}")`;
    document.fonts.add(new FontFace(family, source, { style, weight }));
  }
}
