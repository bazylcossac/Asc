import { existsSync } from "node:fs";
import path from "node:path";
import { readTranslator } from "@/lang";
import LandingPage from "@/components/LandingPage/LandingPage";
import type { Installer } from "@/utils/desktop-download";
import meadow from "../../desktop/ui/icons/meadow.png";

export async function generateMetadata() {
  const t = await readTranslator();
  const title = t("Asc — Ask your screen");
  const description = t(
    "Capture part of your screen and ask AI about it with Asc for Windows, macOS and Linux.",
  );
  return {
    title,
    description,
    // The picture is opengraph-image.jpg.
    openGraph: { type: "website", siteName: "Asc", url: "/", title, description },
    twitter: { card: "summary_large_image", title, description },
    icons: { icon: meadow.src },
  };
}

function installer(filename: Installer, url?: string) {
  if (url?.trim()) return url.trim();
  return existsSync(path.join(process.cwd(), "public", "downloads", filename))
    ? `/downloads/${filename}`
    : `/download/desktop?file=${filename}`;
}

export default function Home() {
  return (
    <LandingPage
      downloads={{
        Windows: [
          {
            label: "Windows 10+ · x64",
            href: installer(
              "Asc-windows-x64.exe",
              process.env.ASC_WINDOWS_X64_URL,
            ),
          },
        ],
        macOS: [
          {
            label: "Apple silicon",
            href: installer(
              "Asc-macos-arm64.dmg",
              process.env.ASC_MACOS_ARM64_URL,
            ),
          },
          {
            label: "Intel",
            href: installer("Asc-macos-x64.dmg", process.env.ASC_MACOS_X64_URL),
          },
        ],
        Linux: [
          {
            label: "AppImage",
            href: installer(
              "Asc-linux-x64.AppImage",
              process.env.ASC_LINUX_APPIMAGE_URL,
            ),
          },
          {
            label: "Debian / Ubuntu",
            href: installer("Asc-linux-x64.deb", process.env.ASC_LINUX_DEB_URL),
          },
        ],
      }}
    />
  );
}
