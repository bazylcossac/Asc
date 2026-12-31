/** The page in the Chrome Web Store, once the extension is there. */
export function extensionStore(address = process.env.ASC_EXTENSION_STORE_URL): string {
  return address && /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)\/[\w\-./]+$/.test(address)
    ? address
    : "";
}
