# Website Asc

## Instalatory na stronie głównej

Przed uruchomieniem lub zbudowaniem strony umieść paczki w lokalnym katalogu `apps/website/public/downloads` albo ustaw publiczne adresy HTTPS w zmiennych środowiskowych. Adres ma pierwszeństwo. Brak pliku i adresu oznacza niedostępny wariant. Po zmianie paczek ponownie zbuduj stronę produkcyjną.

| Plik | Zmienna |
| --- | --- |
| Asc-windows-x64.exe | ASC_WINDOWS_X64_URL |
| Asc-macos-arm64.dmg | ASC_MACOS_ARM64_URL |
| Asc-macos-x64.dmg | ASC_MACOS_X64_URL |
| Asc-linux-x64.AppImage | ASC_LINUX_APPIMAGE_URL |
| Asc-linux-x64.deb | ASC_LINUX_DEB_URL |

## Uruchamianie

Next.js App Router. Z katalogu głównego monorepo:

```sh
bun run dev:website
bun run build:website
bun run --filter @asc/website start
```

Development działa na `http://localhost:3000`. Skopiuj `.env.example` do `.env`, jeśli konfiguracja lokalna nie istnieje. Better Auth korzysta z tej samej bazy PostgreSQL co proxy. Protokół komunikacji z rozszerzeniem pochodzi z `@asc/contracts`.

Pełna instrukcja: [README monorepo](../../README.md). Zachowano dotychczasowe notatki `bugs.md` i `todo.md`.
