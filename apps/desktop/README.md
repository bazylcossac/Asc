# Asc Desktop

Z ikony w pasku menu macOS lub zasobniku systemowym otworzysz rozmowy, uruchomisz zaznaczanie albo zakończysz Asc. Rust obsługuje przechwytywanie, historię, skróty i połączenie z lokalnym Codexem lub Claude Code. Tauri tworzy systemowy WebView przy otwarciu okna. [Wizja desktopu, rozszerzenia i dashboardu](../../docs/asc-conversation-vision.md)

## Pierwsze uruchomienie

1. Zainstaluj aktualny oficjalny Codex CLI lub Claude Code. W zakładce **Limits** wybierz **Sign in** przy dostawcy. Możesz też uruchomić w terminalu `codex login` dla konta ChatGPT lub `claude auth login` dla konta Claude, a następnie odświeżyć status.
2. Otwórz Asc. Naciśnij **Cmd+Shift+9** na macOS albo **Ctrl+Shift+9** na Windows lub Linux/X11.
3. Przeciągnij kursor po fragmencie ekranu. Po zwolnieniu przycisku Asc otworzy rozmowę z miniaturą zrzutu. Esc anuluje zaznaczanie.
4. Wybierz model obok spinacza, napisz pytanie i wyślij. Możesz też wkleić obraz lub dołączyć PNG/JPEG z pliku. **Add to thread** przenosi szkic ze zrzutem do wybranej rozmowy i używa jej dostawcy. Propozycje pod obrazem wypełniają pole pytania.

**Ctrl/Cmd+K** otwiera wyszukiwanie w tytułach i wiadomościach. Enter wybiera pierwszy wynik. Ikona obrazu filtruje rozmowy z załącznikami. Na pasku otwartej rozmowy zmienisz tytuł i przypniesz ją do góry listy. **Ctrl/Cmd+N** wraca do szkicu nowego wątku, a **Ctrl/Cmd+,** otwiera ustawienia.

Lista modeli pochodzi z zainstalowanego CLI. Gwiazdka dodaje model do ulubionych, a obok wybierasz poziom rozumowania. W rozpoczętym wątku możesz zmienić model tego samego dostawcy. Pierścień przy przycisku wysyłania otwiera zajętość kontekstu, tokeny i szacowany koszt wątku. Zakładka **Limits** pokazuje konta, plan, pozostałe limity i czas ich odnowienia. Kreska na pasku oznacza równomierne tempo zużycia. **Settings → Updates** sprawdza na żądanie nowe wydania w GitHub Releases i otwiera pobieranie instalatora w przeglądarce.

Motyw, ikonę aplikacji i powiększenie zmienisz w **Settings → Appearance**. Domyślny motyw jest ciemny. Do wyboru jest też jasny i osiem motywów w kolorach ikon. **Ctrl/Cmd i +** powiększa widok, **Ctrl/Cmd i −** pomniejsza, a **Ctrl/Cmd+0** wraca do 100%. Działa też Ctrl z kółkiem myszy.

Skrót i autostart ustawisz w **Settings**. Aplikacja po autostarcie wyświetla ikonę w zasobniku. Na macOS przy pierwszym przechwyceniu system może poprosić o dostęp do nagrywania ekranu. Na Linuksie potrzebny jest działający zasobnik/AppIndicator. Na Wayland zaznaczanie jest dostępne z okna i z menu, a skrót można przydzielić poleceniu `asc-desktop --capture` w ustawieniach środowiska. Wybór ekranu i przechwytywanie na Wayland zależą od kompozytora i jego uprawnień.

Asc przechowuje wysłane wiadomości i obrazy lokalnie w danych aplikacji bieżącego użytkownika. Niewysłane szkice znikają po zamknięciu okna. Gdy trwa odpowiedź, można zamknąć okno i wrócić z zasobnika. Wybór **Quit Asc** kończy proces.

Asc komunikuje się przez standardowe wejście i wyjście z [Codex App Server](https://learn.chatgpt.com/docs/app-server) lub [Claude Code](https://code.claude.com/docs/en/cli-reference). Po wysłaniu tekst i obraz trafiają przez wybrany program do dostawcy. Każdy wątek zachowuje dostawcę i identyfikator sesji. Asc wyświetla plan i limity zgłoszone przez CLI. Koszt to szacunek według cennika API. Dla Claude podaje go CLI, a dla Codexa liczy go tabela `price` w `codex.rs`. Model spoza tabeli pokazuje same tokeny. Gdy na komputerze jest kilka instalacji Codexa, Asc używa najnowszej. W przypadku innej metody logowania, np. klucza API, Asc prosi o zalogowanie na konto. Przed dystrybucją trzeba potwierdzić sposób rozliczania i [warunki Anthropic](https://code.claude.com/docs/en/legal-and-compliance).

## Pytania modelu i prywatne wartości

Model ma w czacie dwa narzędzia z `src-tauri/src/questions.rs` i żadnego dostępu do poleceń ani plików. `ask_user` pokazuje pytanie z odpowiedziami w miejscu pola wiadomości. Wybierasz kliknięciem lub cyfrą 1–9, a gdy piszesz własną odpowiedź, cyfrą z Alt. Krzyżyk pomija pytanie. Czas oczekiwania na Ciebie nie wlicza się do limitu 240 sekund. Gdy okno jest zamknięte, Asc je otwiera, a gdy jest w tle, miga na pasku zadań.

`request_secret` prosi o hasło, token lub klucz w zasłoniętym polu. Model dostaje tylko znacznik `[[secret:nazwa-id]]`. Wartość zostaje w pamięci Asc do zakończenia programu i nie trafia do historii, logów ani dostawcy. Asc wstawia ją przy kopiowaniu bloku kodu albo po kliknięciu znacznika. Skopiowanie całej odpowiedzi zostawia znacznik. Ochrona nie obejmuje tego, co wpiszesz w zwykłej wiadomości lub pokażesz na zrzucie, ani schowka po skopiowaniu.

Wątki Codexa rozpoczęte przed dodaniem tych narzędzi nie mają ich. Nowe pytania działają w nowym wątku.

## Pytania z rozszerzenia Chrome

Przy starcie Asc rejestruje się w Chrome, Chromium i Edge bieżącego użytkownika jako odbiorca wiadomości od rozszerzenia Asc. Rozszerzenie łączy się dopiero po włączeniu przełącznika w [jego ustawieniach](../extension/README.md). Chrome uruchamia wtedy drugą kopię programu, która tylko przekazuje wiadomości do działającej aplikacji. Pytanie uruchamia Asc w tle, jeśli jest zamknięte. Kod jest w `src-tauri/src/bridge.rs`.

## Budowanie lokalne

Zainstaluj Rust, Bun i [zależności wymagane przez Tauri](https://v2.tauri.app/start/prerequisites/). Paczki linuksowe budujemy na Ubuntu 24.04 ze względu na wymagane nagłówki PipeWire. Listę bibliotek zawiera [workflow](../../.github/workflows/asc-builds.yml).

Uruchamiaj polecenia w `apps/desktop`.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml
bunx @tauri-apps/cli@2.13.1 dev
```

Opcjonalny test obu zainstalowanych CLI sprawdza status bez wysyłania pytania. Uruchom `cargo test --locked --manifest-path src-tauri/Cargo.toml local_cli_status -- --ignored --nocapture`. Test integracyjny z kontem wymaga osobnego sprawdzenia obrazu z unikalnym napisem, kolejnego pytania po ponownym otwarciu i faktycznego rozliczenia u dostawcy.

| Platforma | Komenda pakowania na docelowym systemie | Plik |
| --- | --- | --- |
| Windows 10 i 11 x64 | `bunx @tauri-apps/cli@2.13.1 build --bundles nsis -- --locked` | `*-setup.exe` |
| macOS Intel i Apple Silicon | `bunx @tauri-apps/cli@2.13.1 build --bundles dmg -- --locked` | `.dmg` osobno dla obu architektur |
| Linux x64 | `bunx @tauri-apps/cli@2.13.1 build --bundles deb,appimage -- --locked` | `.deb`, `.AppImage` |

Budowanie bez `--target` używa architektury aktualnej maszyny. Pliki trafiają do `src-tauri/target/release/bundle`. Windows wymaga WebView2, a buildy macOS mają ustawiony cel macOS 13+. Workflow generuje paczki testowe bez podpisu dystrybucyjnego i notaryzacji.

## Paczki z GitHuba

Workflow **Asc downloads** dołącza paczki desktopowe do artefaktów w zakładce **Actions**. Wysłanie taga `v*` publikuje komplet po udanych buildach jako prerelease w **Releases**. Przed tagiem podnieś wersję w `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` i `src-tauri/tauri.conf.json`. Workflow odrzuci tag niezgodny z wersją. **Check for updates** porównuje ją z tagami i czyta API GitHuba bez logowania, dlatego widzi wydania tylko z publicznego repozytorium. Ten sam workflow buduje ZIP rozszerzenia Chrome.

- `asc-extension-local.zip` łączy się z lokalnym webem i proxy Asc. Uruchom je przed parowaniem.
- `asc-extension.zip` dla hostowanego Asc wymaga wersji rozszerzenia ze skryptem `build:release` oraz zmiennych repozytorium `ASC_WEB_ORIGIN` i `ASC_PROXY_ORIGIN` z publicznymi originami HTTPS. Website oraz proxy muszą dopuszczać ID zainstalowanego rozszerzenia. ZIP dla lokalnego Asc jest dostępny również w starszym wariancie rozszerzenia.
- Rozpakuj ZIP, otwórz `chrome://extensions`, włącz tryb dewelopera i wybierz **Załaduj rozpakowane**. Instalacja ze sklepu i automatyczne aktualizacje to osobny kanał dystrybucji.
