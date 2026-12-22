# Asc Desktop

Pierwsza wersja aplikacji pomocniczej w Rust i Tauri. Z ikony w pasku menu macOS lub zasobniku systemowym otworzysz rozmowy, uruchomisz zaznaczanie albo zakończysz Asc. Logikę przechwytywania, historię, skróty i połączenie z Codexem obsługuje Rust. Mały interfejs korzysta z systemowego WebView tworzonego przy otwarciu okna.

## Pierwsze uruchomienie

1. Zainstaluj oficjalny Codex CLI i zaloguj się do swojego konta ChatGPT przez `codex login`.
2. Otwórz Asc. Naciśnij **Cmd+Shift+9** na macOS albo **Ctrl+Shift+9** na Windows lub Linux/X11.
3. Przeciągnij kursor po fragmencie ekranu. Po zwolnieniu przycisku Asc otworzy rozmowę z miniaturą zrzutu. Esc anuluje zaznaczanie.
4. Napisz pytanie i wyślij. Możesz też wkleić obraz, dołączyć PNG/JPEG z pliku i kontynuować rozmowę z Codexem. Pole **Search conversations** przeszukuje tytuły oraz treść rozmów zapisanych w Asc.

Skrót i autostart ustawisz w **Settings**. Aplikacja po autostarcie wyświetla ikonę w zasobniku. Na macOS przy pierwszym przechwyceniu system może poprosić o dostęp do nagrywania ekranu. Na Linuksie potrzebny jest działający zasobnik/AppIndicator. Na Wayland zaznaczanie jest dostępne z okna i z menu, a skrót można przydzielić poleceniu `asc-desktop --capture` w ustawieniach środowiska. Wybór ekranu i przechwytywanie na Wayland zależą od kompozytora i jego uprawnień.

Asc otwiera rozmowy utworzone w aplikacji. Zapisuje rozmowy i wysłane załączniki w danych aplikacji bieżącego użytkownika. Przy wysłaniu przekazuje tekst i obraz lokalnemu Codex App Server, który wysyła zapytanie do OpenAI zgodnie z zalogowanym kontem ChatGPT. Integracja Claude Code pozostaje kolejnym etapem.

## Budowanie lokalne

Zainstaluj Rust, Bun i [zależności wymagane przez Tauri](https://v2.tauri.app/start/prerequisites/). Paczki linuksowe budujemy na Ubuntu 24.04 ze względu na wymagane nagłówki PipeWire. Listę bibliotek zawiera [workflow](../../.github/workflows/asc-builds.yml).

Uruchamiaj polecenia w `apps/desktop`.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml
bunx @tauri-apps/cli@2.13.1 dev
```

| Platforma | Komenda pakowania na docelowym systemie | Plik |
| --- | --- | --- |
| Windows 10 i 11 x64 | `bunx @tauri-apps/cli@2.13.1 build --bundles nsis -- --locked` | `*-setup.exe` |
| macOS Intel i Apple Silicon | `bunx @tauri-apps/cli@2.13.1 build --bundles dmg -- --locked` | `.dmg` osobno dla obu architektur |
| Linux x64 | `bunx @tauri-apps/cli@2.13.1 build --bundles deb,appimage -- --locked` | `.deb`, `.AppImage` |

Budowanie bez `--target` używa architektury aktualnej maszyny. Pliki trafiają do `src-tauri/target/release/bundle`. Windows wymaga WebView2, a buildy macOS mają ustawiony cel macOS 13+. Workflow generuje paczki testowe bez podpisu dystrybucyjnego i notaryzacji.

## Paczki z GitHuba

Workflow **Asc downloads** dołącza paczki desktopowe do artefaktów w zakładce **Actions**. Wysłanie taga `v*` publikuje komplet po udanych buildach jako prerelease w **Releases**. Ten sam workflow buduje ZIP rozszerzenia Chrome.

- `asc-extension-local.zip` łączy się z lokalnym webem i proxy Asc. Uruchom je przed parowaniem.
- `asc-extension.zip` dla hostowanego Asc wymaga wersji rozszerzenia ze skryptem `build:release` oraz zmiennych repozytorium `ASC_WEB_ORIGIN` i `ASC_PROXY_ORIGIN` z publicznymi originami HTTPS. Website oraz proxy muszą dopuszczać ID zainstalowanego rozszerzenia. ZIP dla lokalnego Asc jest dostępny również w starszym wariancie rozszerzenia.
- Rozpakuj ZIP, otwórz `chrome://extensions`, włącz tryb dewelopera i wybierz **Załaduj rozpakowane**. Instalacja ze sklepu i automatyczne aktualizacje to osobny kanał dystrybucji.
