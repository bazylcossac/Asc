# Własne motywy

W Asc Desktop możesz zrobić własny motyw, zmienić go, wyeksportować do pliku i wczytać plik od kogoś innego. Wszystko jest w **Settings → Appearance → Theme**. Własne motywy zostają na tym komputerze.

## Edytor

- **Create a theme** otwiera pole, w którym opisujesz motyw, a model go tworzy. **Duplicate** zaczyna od kopii motywu, którego używasz, także wbudowanego.
- Do pola wkleisz do 4 obrazków, na przykład zrzut aplikacji, której kolory Ci się podobają. **Add picture** dodaje je z dysku. Gdy poprosisz o obrazek w tle, Asc zmniejszy go i zapisze w motywie.
- Potem w tym samym polu opisujesz poprawki, na przykład „ciemniej”. **Undo** wraca do wersji sprzed zmiany.
- **Import a file** otwiera plik motywu. Skopiowany plik możesz też wkleić do pola.
- W **Adjust by hand** zmienisz wszystko sam: kolory, krajobraz i CSS.
- Nowe kolory widać od razu w całym oknie, a tło rozmowy i resztę CSS w rozmowie po zapisaniu. **Cancel** przywraca poprzedni motyw. Jeśli wyjdziesz z edytora inaczej, szkic czeka do następnego otwarcia, ale tylko do zamknięcia aplikacji.
- Wybierasz trzy kolory: tło, akcent i tekst. Resztę Asc tworzy sam i dba o jej czytelność. Pojedyncze kolory zmienisz w **All colors**, a strzałka obok przywraca kolor tworzony przez Asc.
- Gdy tekst ma kontrast poniżej 4,5:1, edytor ostrzega, ale pozwala zapisać motyw.
- **Landscape and app icon** wybiera krajobraz i ikonę jednego z wbudowanych motywów. Bez wyboru krajobraz jest taki jak w Ciemnym lub Jasnym, a ikona zostaje bez zmian.

Prawy przycisk myszy na własnym motywie otwiera menu z edycją, zmianą nazwy, eksportem i usunięciem. Eksport zapisuje plik w Pobranych i pokazuje go w folderze.

## Motyw od modelu

Motyw tworzy Claude Code (model Sonnet) albo Codex (domyślny model). Gdy masz oba, wybierasz przy przycisku. To jedno zapytanie z Twojego planu, bez narzędzi i bez zapisywania wątku. Model dostaje opis, obrazki i obecny szkic. Duże obrazki ze szkicu zastępuje w zapytaniu nazwa, a Asc wstawia je z powrotem.

Odpowiedź przechodzi te same kontrole co plik od obcej osoby. Kolor, którego Asc nie umie odczytać albo przez który tekst byłby nieczytelny, zastępuje kolor tworzony przez Asc. Motyw zapisujesz dopiero przyciskiem **Save**.

## Gdy motyw coś zasłoni

**Ctrl+Shift+D** (na Macu **Cmd+Shift+D**) przełącza na wbudowany motyw Dark. To samo robi pozycja **Switch to the dark theme** w menu ikony Asc w zasobniku, na które żaden motyw nie ma wpływu. Własny motyw zostaje na liście i można go poprawić, bo jego CSS nie działa w ustawieniach. Gdy jego kolory są za mało czytelne, ustawienia mają zwykłe kolory motywu Dark lub Light.

## Format pliku

Plik ma nazwę `*.asc-theme.json` i najwyżej 256 KB:

```json
{
  "version": 1,
  "name": "Nightfall",
  "appearance": "dark",
  "canvas": "#1a1b26",
  "accent": "#7aa2f7",
  "colors": {
    "message": "#292e42",
    "error": "#f7768e"
  },
  "scene": "aurora",
  "css": ".message.user { border-radius: 4px; }"
}
```

| Pole | Znaczenie |
| --- | --- |
| `version` | Wersja formatu, teraz `1`. Można pominąć. |
| `name` | Nazwa, do 48 znaków. Wymagana. |
| `appearance` | `dark` albo `light`. Wymagane. |
| `canvas` | Kolor tła okna. Wymagany. |
| `accent` | Kolor głównych przycisków i wyróżnień. Wymagany. |
| `colors` | Pojedyncze kolory zamiast tych, które tworzy Asc. |
| `scene` | Krajobraz i ikona: `dark`, `light`, `meadow`, `fireflies`, `sunset`, `aurora`, `canyon`, `glacier`, `sakura` lub `coast`. |
| `css` | Własny CSS, do 100 000 znaków. |

Kolor zapisz jako `#rgb`, `#rrggbb`, `rgb()`, `hsl()` lub `oklch()`. Asc zapamiętuje go jako `#rrggbb`. Nazwy kolorów, takie jak `red`, i `var()` nie działają.

Kolory w `colors`:

- Powierzchnie: `sidebar`, `panel` (panele, menu, pole wiadomości), `message` (Twoje wiadomości).
- Tekst: `foreground`, `secondary`, `muted`, `accent` (linki i wyróżnienia).
- Przyciski: `primary`, `primary-text`, `focus`.
- Wypełnienia i linie: `border`, `edge`, `soft`, `hover`, `active`, `track`. Tylko te mogą być przezroczyste, na przykład `#ffffff17`.
- Sygnały: `error`, `error-bar`, `warn`, `warn-bar`, `ok`.
- Kod: `code-keyword`, `code-string`, `code-number`, `code-title`, `code-type`.

## Motywy z T3 Code

**Import** czyta też pliki `*.t3-theme.json`. Asc bierze z nich tło, akcent, kolory mające u nas odpowiednik i kolory kodu. Z własnego CSS bierze tylko tło rozmowy, także z obrazkiem, bo reszta dotyczy strony T3 Code. Edytor pisze, co pominął.

Najkrótszy plik, czyli `name`, `appearance`, `canvas` i `accent`, działa w obu aplikacjach.

## Własny CSS

CSS zmienia wygląd listy wątków, paska tytułu, rozmowy i panelu zrzutów. Przydatne klasy to `.thread`, `.message.user`, `.message.assistant`, `.markdown` i `.code-block`. W regułach możesz używać kolorów motywu, na przykład `var(--accent)`.

Tło całej rozmowy ustawisz na `.workspace`, a okna na `.shell`:

```css
.workspace { background: url("data:image/webp;base64,…") center / cover; }
```

Na dużych powierzchniach (`.shell`, `.sidebar`, `.titlebar`, `.workspace`, `.messages`, `.shots`) działają tylko właściwości `background`.

Asc pomija:

- `@import`, `image-set()`, `image()`, `src()` i `url()` inne niż `data:image/…` oraz `#id`, także zapisane znakami ucieczki. Taki CSS nie da się też zapisać.
- `@font-face`, `@property`, `@layer`, `@scope` i inne reguły dotyczące całej strony. Działają `@media`, `@supports`, `@container` oraz `@keyframes` o nazwie zaczynającej się od `theme-`.

W nakładce działa ten sam CSS. Okienka ustawiania miejsc czatów mają tylko kolory motywu, a zaznaczanie obszaru zawsze wygląda tak samo.

## Granica bezpieczeństwa

Motyw może pochodzić od obcej osoby, a model z dostępem do komputera prosi w oknie Asc o zgodę. Dlatego motyw nie może udawać, zasłonić ani zmienić tej prośby:

1. **CSS nie sięga do pola wiadomości.** Tam są pytania modelu, przycisk **Allow**, prywatne wartości i wybór dostępu. Reguły działają wewnątrz `@scope` obejmującego tylko wymienione wyżej części okna. Menu, okna dialogowe, ustawienia i panel pytania na boku też są poza zasięgiem. To samo dotyczy listy działań modelu i udzielonych zgód w rozmowie.
2. **CSS nie może niczego położyć na wierzchu.** Każda z tych części ma `contain: paint`, więc przeglądarka przycina jej zawartość do jej własnego prostokąta, także elementy z `position: fixed`.
3. **Podczas prośby o zgodę lub prywatną wartość CSS jest wyłączony w całym oknie.** Tak samo jest przy usuwaniu wątku, który ma worktree.
4. **Prośba ma zwykłe kolory motywu Dark lub Light**, więc nie ukryją jej też kolory z pliku. Wybór dostępu dostaje je wtedy, gdy kolory motywu są za mało czytelne.
5. **Motyw niczego nie wczytuje.** Asc sprawdza CSS przy imporcie i zapisie, a potem każdą regułę po odczytaniu jej przez przeglądarkę. Polityka CSP aplikacji zostaje bez zmian i blokuje obce adresy niezależnie od tego.

Gdy przeglądarka systemu nie zna `@scope`, działają tylko kolory, bez CSS.

Kod: `apps/desktop/ui/theme-engine.js` (kolory i CSS), `theme-file.js` (pliki), `theme-editor.js`, `theme-wish.js` i `custom-themes.js` (ustawienia), `apps/desktop/src-tauri/src/theme_maker.rs` (zapytanie do modelu) oraz `apps/desktop/src-tauri/src/custom_themes.rs`, który jeszcze raz sprawdza każdy motyw i zapisuje go w `themes.json` w folderze danych aplikacji.

## Konto i inne urządzenia

Własny motyw nie trafia na konto. Leży na tym komputerze nad motywem wbudowanym, a inne komputery, dashboard i rozszerzenie dalej pokazują ostatnio wybrany motyw wbudowany. Zmiana motywu na innym urządzeniu nie zdejmuje własnego motywu tutaj. Robi to dopiero wybór motywu wbudowanego w tej aplikacji.
