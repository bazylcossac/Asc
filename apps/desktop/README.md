# Asc Desktop

Z ikony w pasku menu macOS lub zasobniku systemowym otworzysz rozmowy, uruchomisz zaznaczanie albo zakończysz Asc. Rust obsługuje przechwytywanie, historię, skróty i połączenie z lokalnym Codexem lub Claude Code. Skrót otwiera czat nad innymi aplikacjami, a okno Asc Desktop jest jego uzupełnieniem. [Wizja desktopu, rozszerzenia i dashboardu](../../docs/asc-conversation-vision.md)

## Pierwsze uruchomienie

1. Otwórz **Settings → Models and limits**. Jeśli Asc nie wykryje Codexa lub Claude Code, wybierz **Install** przy dostawcy, a potem **Sign in**. Oficjalny instalator trafia do katalogu użytkownika, bez hasła administratora i bez npm. Możesz też uruchomić w terminalu `codex login` dla konta ChatGPT lub `claude auth login` dla konta Claude, a następnie odświeżyć status. Codex musi być w wersji 0.160.0 lub nowszej.
2. Otwórz Asc. Przytrzymaj przez sekundę **Cmd** na macOS albo **Ctrl** na Windows lub Linuksie z X11. Działa też **Cmd+Shift+9** na macOS i **Ctrl+Shift+9** na Windows lub Linuksie z X11.
3. Przeciągnij kursor po fragmencie ekranu. Po zwolnieniu przycisku obok zaznaczenia pojawi się nakładka z czatem i miniaturą zrzutu. Esc anuluje zaznaczanie, a na Windows także prawy przycisk myszy. Na macOS przytrzymana spacja przesuwa zaznaczony fragment. Rogi ramki są zaokrąglone, ale zrzut obejmuje cały prostokąt.
4. Wybierz model, napisz pytanie i wyślij. Możesz też dołączyć [obrazy i pliki](#załączniki): wkleić je, wybrać lub upuścić na oknie. **Add to thread** przenosi szkic z załącznikami do wybranej rozmowy i używa jej dostawcy. Pod nowym zrzutem pojawiają się trzy propozycje pytań dobrane do jego treści. W nakładce kliknięcie wysyła pytanie, a w oknie aplikacji wypełnia pole.

## Nakładka i okno aplikacji

Skrót otwiera nakładkę, czyli mały czat nad innymi aplikacjami. Okno Asc Desktop pozostaje tam, gdzie było, i służy do historii, ustawień i dłuższej pracy. Zrzut trafia do niego tylko z jego własnych przycisków **Capture region**: na ekranie nowego wątku i pod polem wiadomości.

- Gdy nakładka jest zamknięta, zrzut zaczyna nowy wątek. Gdy jest otwarta, kolejny zrzut dołącza do jej wiadomości, a propozycje pytań zostają te z pierwszego, żeby nie zużywać limitu na kolejne. Jedna wiadomość mieści do 8 obrazów i 8 plików.
- **Settings → Capture → When a chat is already open** zmienia to na otwieranie kolejnej nakładki z osobnym wątkiem. Przycisk zaznaczania w polu wiadomości zawsze dodaje zrzut do swojej nakładki. Karty odpowiadają niezależnie od siebie.
- Karta staje obok zaznaczenia: po prawej, po lewej, pod nim albo nad nim, tam gdzie się zmieści. Zasłania je tylko wtedy, gdy z żadnej strony nie ma miejsca. Rośnie z odpowiedzią do 620 px i daje się przeciągać za górny pasek. Ikona dymka otwiera listę wątków.
- Dwuklik w nazwę wątku lub puste miejsce na górnym pasku zwija kartę. Dwuklik w zwinięty pasek rozwija ją ponownie. Nadal możesz zwinąć kartę kreską i rozwinąć jednym kliknięciem w tytuł. **Esc** zamyka kolejno menu, listę wątków i kartę, a w trakcie odpowiedzi zwija ją do paska.
- **Esc** działa tak samo, gdy klawiaturę ma inny program. Zamyka wtedy kartę użytą ostatnio, jedną na naciśnięcie, a tamten program tego naciśnięcia nie dostaje. Asc zajmuje klawisz tylko wtedy, gdy na ekranie jest rozwinięta karta. Podczas zaznaczania, w oknie Asc Desktop i przy karcie zwiniętej do paska Esc działa jak zwykle, więc do dłuższej pracy obok odpowiedzi, na przykład w Vimie, zwiń kartę kreską. Skróty z modyfikatorem, jak Shift+Esc, nie są zajmowane. Na Waylandzie Esc działa tylko w karcie. Kod jest w `src-tauri/src/escape.rs`.
- Gdy otwarte są co najmniej dwie karty, **Tab** w polu wiadomości przechodzi do następnej, a **Shift+Tab** do poprzedniej. Działa też na karcie zwiniętej do paska. Gdy w pustym polu widać [propozycję następnego pytania](#propozycja-następnego-pytania), **Tab** najpierw ją przyjmuje, a dopiero kolejny przełącza kartę. **Shift+Tab** zawsze przełącza.
- Ikona strzałki przenosi wątek razem ze szkicem do okna Asc Desktop.
- **Quick chat** w menu ikony Asc otwiera nakładkę bez zrzutu.

Zainstalowana aplikacja przy pierwszym uruchomieniu raz włącza start z systemem. Uruchamia się wtedy tylko w pasku menu i od razu wczytuje nakładkę, więc pierwszy skrót działa tak szybko jak kolejne. Autostart wyłączysz w **Settings → General**. Wersja deweloperska go nie włącza.

W oknie Asc Desktop po lewej stronie rozmowy jest po jednej kresce na każde pytanie. Najechanie pokazuje początek pytania i jego zrzut, a kliknięcie przewija do wiadomości. Panel po prawej zbiera zrzuty z otwartego wątku. Kliknięcie zrzutu przewija do pytania, a ikona w jego rogu otwiera pełny rozmiar. Panel chowa ikona na górnym pasku. Kod obu elementów jest w `ui/timeline.js`.

Nakładka to `ui/index.html` w oknie o etykiecie `overlay`, a kolejne mają etykiety `overlay-2`, `overlay-3` i dalej. Położeniem i rozmiarem zajmuje się `src-tauri/src/overlay.rs`, a zachowaniem karty `ui/overlay.js`. Po zamknięciu okno zostaje ukryte w pamięci, żeby kolejne otwarcie było natychmiastowe. Na macOS okno nakładki jest panelem `NSPanel`, który dostaje klawiaturę bez aktywowania Asc, dlatego okno aplikacji nie wychodzi na wierzch. Przezroczystość na macOS wymaga `macOSPrivateApi`, czego nie dopuszcza Mac App Store.

Nakładka działa też nad grami. Na macOS leży nad oknami w pełnym ekranie, a kliknięcie w nią nie aktywuje Asc, więc gra pozostaje aktywną aplikacją. Klawiatura trafia do nakładki, dopóki jest otwarta. Na Windows ustaw w grze tryb okna bez ramek, bo gra w wyłącznym pełnym ekranie minimalizuje się po utracie fokusu. Okno Asc Desktop jest zwykłym oknem i po otwarciu przejmuje fokus.

Na macOS 26 i nowszym karta, pole wiadomości i menu nakładki to systemowy Liquid Glass. Strona podaje położenie szyb w `ui/overlay.js`, a `src-tauri/src/glass.rs` układa je pod nią. Wyłączysz go w **Settings → Appearance → Liquid Glass → Chat over other apps**. Gdy w macOS jest włączone **Reduce transparency**, szkło jest prawie kryjące. Starsze systemy, Windows i Linux mają zwykłą kartę.

## Dyktowanie

Na macOS ikona mikrofonu w polu wiadomości albo **Cmd+D** włącza dyktowanie, w oknie aplikacji i w nakładce. Tekst pojawia się na bieżąco w miejscu kursora. Czerwony kwadrat lub ponowne **Cmd+D** kończy nagrywanie, Enter kończy je i od razu wysyła, a **Esc** odrzuca podyktowany tekst. Mikrofon wyłącza się też, gdy pole wiadomości zniknie z widoku, na przykład po zmianie wątku, zwinięciu karty lub zamknięciu okna.

Mowę zamienia na tekst systemowy `SFSpeechRecognizer`. Asc nie zapisuje nagrania. Gdy macOS obsługuje język offline, jak polski i angielski na macOS 26, dźwięk nie opuszcza komputera. W przeciwnym razie trafia do Apple. Język zmienisz w **Settings → General → Dictation language**, a domyślnie jest to język systemu. Dla polskiego macOS nie dodaje interpunkcji. Przy pierwszym użyciu system pyta o mikrofon i rozpoznawanie mowy. Na Windows i Linuksie ikony nie ma. Kod jest w `src-tauri/src/dictation.rs` i `ui/dictation.js`.

## Czytanie na głos

Ikona głośnika pod gotową odpowiedzią, obok kopiowania, czyta ją głosem systemu. Działa w oknie aplikacji, w nakładce i w dashboardzie. W całym Asc czytana jest jedna odpowiedź naraz, a start następnej zatrzymuje poprzednią. Czytanie trwa po przejściu do innego wątku i po zwinięciu karty do paska. Kończy je ponowne kliknięcie, usunięcie wątku, zamknięcie okna lub karty, włączenie dyktowania i zakończenie Asc. Rozpoczęcie czytania wyłącza dyktowanie.

Głos dobiera się do języka odpowiedzi, a gdy system takiego nie ma, czyta głos domyślny. Głosy dodasz w ustawieniach systemu. Asc niczego nie pobiera i używa tylko głosów działających na komputerze (`localService`), bo głosy online wysyłają tekst na serwer. Gdy nie ma żadnego lokalnego głosu, jak zwykle na Linuksie, ikony nie ma.

Asc czyta sam tekst. Pomija bloki kodu, adresy stron, emoji i wzory w osobnych liniach, a w miejscu prywatnych wartości i długich wzorów robi pauzę. Tabele czyta wierszami. Pod odpowiedzią z samym kodem ikony nie ma. Przygotowanie tekstu i wybór głosu są w `ui/spoken.js`, a odtwarzanie przez `speechSynthesis` w `ui/reading.js`.

## Skróty i ustawienia

**Ctrl/Cmd+K** otwiera wyszukiwanie w tytułach i wiadomościach. Enter wybiera pierwszy wynik. Na liście są przypięte wątki, foldery, a pod nimi wątki bez folderu, od ostatnio używanego. W oknie aplikacji najechanie na wątek pokazuje jego pierwsze pytanie i do pięciu zrzutów. Pinezka, która pojawia się po najechaniu na wątek, przypina go do góry listy. Na pasku otwartej rozmowy też ją przypniesz, a także zmienisz jej tytuł.

Wątek na liście mówi, co się w nim dzieje: **Working**, gdy powstaje odpowiedź, **Question**, gdy czeka ona na użytkownika, **Done**, gdy jest gotowa, a **Failed**, gdy się nie udała. **Done** i **Failed** znikają po otwarciu wątku, także w innym oknie lub w panelu na stronie, a potem wraca godzina. Znak zostaje po ponownym uruchomieniu Asc. Odpowiedź zatrzymana przez użytkownika go nie dostaje.

Ikona folderu z plusem obok nagłówka **Wątki** tworzy folder. Przeciągnij na nią rozmowę, żeby od razu trafiła do nowego folderu, albo upuść rozmowę na nazwę istniejącego folderu. Upuszczona poza folderami wraca na zwykłą listę. Te same opcje znajdziesz pod prawym przyciskiem myszy w **Przenieś do folderu**. Każdy wątek może być w jednym folderze, a pinezka przenosi go na górę tego folderu. Kliknięcie nazwy zwija lub rozwija folder. W menu **…** zmienisz nazwę lub usuniesz folder. Jego wątki zostaną w historii.

Prawy przycisk myszy na wątku otwiera menu, w oknie aplikacji i w nakładce. Można tam przypiąć wątek, zmienić jego nazwę, uśpić go na 3, 6, 12 lub 24 godziny albo 7 dni i go usunąć. Gdy limit jest wyczerpany, można go też uśpić [do odnowienia limitu](#wyczerpany-limit). Uśpiony wątek czeka w zwiniętej sekcji **Snoozed** na dole listy, a o wybranej porze wraca na górę z ikoną zegara. Wysłanie w nim wiadomości kończy drzemkę. Usunięcie kasuje wątek, jego zrzuty i kopie plików z dysku, bez możliwości cofnięcia. Historia sesji, którą prowadzi CLI dostawcy, zostaje. Menu jest w `ui/menu.js`.

Historia jest w pliku `conversations.json`. Okna dostają krótki opis każdego wątku i wiadomości tylko z otwartego, a szukanie w treści robi Rust (`src-tauri/src/threads.rs`). **Settings → Account and data → Delete old threads** usuwa razem ze zrzutami i plikami wątki bez wiadomości od 7, 30, 90 lub 365 dni (`src-tauri/src/retention.rs`). Domyślnie jest wyłączone. Przypięte, uśpione i odpowiadające wątki oraz te z wiadomością w kolejce zostają, podobnie jak te ze starych wersji bez daty i te, których worktree jest jeszcze na dysku. Historia, zrzuty i pliki nie są szyfrowane. Codex i Claude Code mają własne kopie rozmów w swoich katalogach i tych Asc nie usuwa. Uszkodzonego pliku Asc nie kasuje. Zmienia mu nazwę na `conversations-damaged-*.json`, zaczyna z pustą historią i mówi o tym w oknie.

**Ctrl/Cmd+N** wraca do szkicu nowego wątku, a **Ctrl/Cmd+,** otwiera ustawienia. **Ctrl/Cmd+J** otwiera [pytanie na boku](#pytanie-na-boku).

Na dole panelu bocznego, nad listą wątków, jest wyspa z ikonami: konto, limity i ustawienia po lewej, a aktualizacje po prawej. Kliknięcie ostatniej sprawdza wersję na miejscu: ikona się obraca, a wyspa rozwija się o linijkę tylko wtedy, gdy jest nowa wersja. Gdy jej nie ma albo GitHub nie odpowiada, ikona po prostu się zatrzymuje, a wynik jest w **Settings → General**. Podczas pobierania jest w niej pasek z procentami, a potem ikona zmienia się w ponowne uruchomienie. Gdy wersję trzeba zainstalować ręcznie, ikona pobiera instalator.

Lista modeli pochodzi z zainstalowanego CLI. Gwiazdka dodaje model do ulubionych, a obok wybierasz poziom rozumowania. W rozpoczętym wątku możesz zmienić model tego samego dostawcy. Pierścień przy przycisku wysyłania otwiera zajętość kontekstu, tokeny i szacowany koszt wątku. W **Settings → Models and limits → Default models** ustawisz osobno dla Codexa i Claude Code model i poziom rozumowania, od których zaczynają się nowe wątki. Bez tego Asc bierze ostatnio używany model. Nowy wątek zaczyna się u ostatnio używanego dostawcy. Po zmianie modelu domyślnego przechodzą na niego też wcześniejsze wątki tego dostawcy, a późniejszy wybór modelu w wątku ma pierwszeństwo. Wątek kontynuowany w rozszerzeniu zostaje przy swoim modelu. Wybór modelu w wątku nie zmienia ustawień domyślnych. **Settings → Models and limits** pokazuje połączenie z Codexem i Claude Code. OpenRouter i Kilo Code są tam na razie tylko makietą bez działającego połączenia. Zakładka **Limits** pokazuje konta, plan, pozostałe limity i czas ich odnowienia. Kreska na pasku oznacza równomierne tempo zużycia.

Asc sam szuka nowej wersji w GitHub Releases zaraz po starcie, po otwarciu okna lub powrocie do niego (najwyżej raz na 10 minut) i co 4 godziny, i pobiera ją w tle. Okno otwiera się bez czekania na GitHuba. Gdy GitHub nie odpowie w 15 sekund, Asc ponawia próbę po 20 sekundach, po minucie, po 5 minutach i dalej co 15 minut. O nowej wersji informuje mała karta przy każdym otwarciu okna, aż do aktualizacji, a jej przycisk **Update** otwiera **Settings → General**. Gdy wersja jest gotowa, w oknie jest też przycisk **Restart to update**. Kliknięcie podmienia aplikację i uruchamia ją ponownie. Na Windows instalator działa w tle, bez własnego okna. Przycisk jest nieaktywny, dopóki trwa choć jedna odpowiedź, a przed utratą niewysłanej wiadomości Asc pyta o zgodę. **Settings → General** pokazuje wersję, opis zmian, postęp pobierania i błędy. Instalacja z `.deb` oraz wersje bez pliku `latest.json` (do 0.4.0) wymagają ręcznego pobrania instalatora.

Motyw, ikonę aplikacji i powiększenie zmienisz w **Settings → Appearance**. Domyślny motyw jest ciemny. Do wyboru jest też jasny i osiem motywów w kolorach ikon. Zmiana motywu zmienia też ikonę aplikacji na tę o tej samej nazwie, także gdy motyw przyszedł z dashboardu lub z konta. Potem możesz wybrać inną ikonę, która zostaje do następnej zmiany motywu. **Ctrl/Cmd i +** powiększa widok, **Ctrl/Cmd i −** pomniejsza, a **Ctrl/Cmd+0** wraca do 100%. Działa też Ctrl z kółkiem myszy. Okno aplikacji i nakładka mają osobne powiększenie: skróty zmieniają to okno, w którym jesteś, a w **Settings → General** ustawisz oba.

Pod listą motywów możesz opisać własny, także z wklejonym obrazkiem, a model go stworzy (**Create a theme**). Możesz też skopiować używany (**Duplicate**) albo wczytać plik `*.asc-theme.json` lub motyw z T3 Code (**Import**). Edytor pokazuje zmiany od razu, pozwala poprawić kolory i CSS ręcznie i ostrzega przed słabym kontrastem. Własny motyw zostaje na tym komputerze, w `themes.json` w folderze danych aplikacji, a na koncie zostaje ostatnio wybrany motyw wbudowany. Gdy motyw coś zasłoni, **Ctrl/Cmd+Shift+D** albo **Switch to the dark theme** w menu ikony Asc przełącza na ciemny. Motyw nie może nic wczytać z internetu ani zmienić prośby modelu o zgodę. Format pliku, zasady CSS i granicę bezpieczeństwa opisuje [docs/themes.md](../../docs/themes.md).

W **Ustawienia → Przechwytywanie** kliknij pole **Przechwytywanie po przytrzymaniu**, naciśnij wybrane klawisze i puść je. Możesz użyć samego modyfikatora (np. Ctrl lub Cmd), kilku modyfikatorów (np. Ctrl+Shift) lub skrótu z dodatkowym klawiszem (np. Ctrl+Shift+7). Esc anuluje zmianę. W polu **Czas przytrzymania** zmienisz opóźnienie lub wyłączysz gest.

Skrót z dodatkowym klawiszem jest zarezerwowany dla Asc nawet przy krótkim naciśnięciu. Wybierz inny niż skrót do natychmiastowego przechwytywania i skróty używane w pozostałych aplikacjach. Na Windows użyj lewego Alt w połączeniu z Ctrl, bo prawy Alt może działać jako AltGr. Gest nie działa w grach pełnoekranowych Direct3D ani w oknach uruchomionych jako administrator na Windows. Na Linuksie gest wymaga X11 z XInput 2. Kod jest w `src-tauri/src/hold.rs` i `src-tauri/src/hold_linux.rs`.

Skrót, autostart i propozycje pytań ustawisz w **Settings**. Aplikacja po autostarcie wyświetla ikonę w zasobniku. Na macOS przy pierwszym przechwyceniu system może poprosić o dostęp do nagrywania ekranu. Na Linuksie potrzebny jest działający zasobnik/AppIndicator. Na Wayland zaznaczanie jest dostępne z okna i z menu, a skrót można przydzielić poleceniu `asc-desktop --capture` w ustawieniach środowiska. Wybór ekranu i przechwytywanie na Wayland zależą od kompozytora i jego uprawnień.

Nowy wątek zaczyna się od krótkiej listy: przechwycenie obszaru, dołączenie pliku i powrót do ostatniego wątku. **Settings → Appearance → New thread → Landscape** pokazuje zamiast niej krajobraz motywu, a **Moving landscape** włącza jego ruch. Bez wyboru użytkownika ruch zależy od ustawienia systemu, które ogranicza animacje. **Liquid Glass → Message box** zmienia pole wiadomości w szkło, przez które widać krajobraz, a w rozmowie nadaje mu odcień motywu. Te wybory zostają na tym komputerze. Kod jest w `ui/backdrop.js`, a rysuje go ten sam shader co ekran logowania (`ui/scenery.js`). Animacja ma około 60 klatek na sekundę także na szybszym monitorze i zatrzymuje się, gdy pracujesz w innym oknie.

**Settings → Account and data → Browse screenshots** pokazuje obrazy ze wszystkich wątków, od najnowszego. Wyszukiwarka filtruje zrzuty po tytule wątku, dacie i godzinie zapisu. **Esc** w polu wyszukiwania czyści wpisany tekst. Kliknięcie obrazu otwiera pełny rozmiar, a kliknięcie tytułu przenosi do wiadomości w wątku. **Open folder** otwiera katalog z plikami. Kod jest w `ui/gallery.js`.

Asc przechowuje wysłane wiadomości, obrazy i pliki lokalnie w danych aplikacji bieżącego użytkownika. Kopie plików są w podkatalogu `Files`, a obrazy w podkatalogu `Screenshots`. Do wersji 0.8.0 nazywał się `images`, a nowsza wersja przenosi z niego pliki przy starcie. Niewysłane szkice znikają po zamknięciu okna. Gdy trwa odpowiedź, można zamknąć okno i wrócić z zasobnika, pisać w innym wątku albo dodać kolejną wiadomość do [kolejki](#kolejka-wiadomości). Odpowiadać może naraz do 8 wątków, każdy na jedną wiadomość, a **Stop** zatrzymuje tylko otwarty wątek. Limit jest wspólny dla okien Asc, rozszerzenia i dashboardu (`MAX_RUNS` w `src-tauri/src/chat.rs`). Wybór **Quit Asc** kończy proces.

Asc komunikuje się przez standardowe wejście i wyjście z [Codex App Server](https://learn.chatgpt.com/docs/app-server) lub [Claude Code](https://code.claude.com/docs/en/cli-reference). Po wysłaniu tekst, obrazy i treść plików trafiają przez wybrany program do dostawcy. Obraz w szkicu nowego wątku trafia tam od razu, żeby mały model (Haiku lub najtańszy znany model Codexa) zaproponował pytania. To zapytanie zużywa limit planu, nie zapisuje się w historii i nie wchodzi do kosztu wątku. Program dostawcy startuje już przy zaznaczaniu obszaru, a do modelu nic wtedy nie wychodzi. Propozycje pojawiają się po kolei, gdy model je pisze. Claude Code kończy się po odpowiedzi, a Codex czeka na następny zrzut i zamyka się po 5 minutach bez niego albo od razu po wyłączeniu propozycji. Gdy się nie uda, Asc pokazuje ogólne propozycje. **Settings → Capture → Suggest questions** wyłącza je i wtedy obraz wychodzi z komputera dopiero z wiadomością. Kod jest w `src-tauri/src/suggestions.rs` i `ui/suggestions.js`. Nowy wątek ma najpierw tytuł z początku pytania. Po odpowiedzi ten sam mały model dostaje początek pytania i odpowiedzi, bez zrzutów, i pisze krótki tytuł. To też zużywa limit planu. Gdy się nie uda, tytuł zostaje, a Asc próbuje znowu po następnej odpowiedzi. Nazwy nadanej ręcznie Asc nie zmienia. Kod jest w `src-tauri/src/titles.rs`. Każdy wątek zachowuje dostawcę i identyfikator sesji. Asc wyświetla plan i limity zgłoszone przez CLI. Koszt to szacunek według cennika API. Dla Claude podaje go CLI, a dla Codexa liczy go tabela `price` w `codex.rs`. Model spoza tabeli pokazuje same tokeny. Gdy na komputerze jest kilka instalacji Codexa, Asc używa najnowszej. W przypadku innej metody logowania, np. klucza API, Asc prosi o zalogowanie na konto. Przed dystrybucją trzeba potwierdzić sposób rozliczania i [warunki Anthropic](https://code.claude.com/docs/en/legal-and-compliance).

## Załączniki

Do wiadomości dołączysz obrazy (PNG, JPEG, WebP, GIF), pliki PDF i pliki tekstowe: kod, Markdown, CSV, JSON, logi i podobne. Wybierz je spinaczem, wklej albo upuść na oknie Asc Desktop, na nakładce lub na karcie zwiniętej do paska. Można dodać kilka naraz. Plik upuszczony na wątku z listy otwiera ten wątek i dołącza się do jego szkicu. Nakładka nie ma spinacza, więc pliki się do niej wkleja lub upuszcza.

Typ rozpoznaje Rust po treści, a nie po rozszerzeniu. Folder, program, archiwum i dokument Worda Asc odrzuca i mówi dlaczego. Tekst musi być w UTF-8 lub UTF-16. WebP i GIF zmienia na PNG, a z GIF bierze tylko pierwszą klatkę.

| Limit | Wartość |
| --- | --- |
| Pliki w wiadomości | 8, a do tego 8 obrazów |
| Pliki upuszczone naraz | 16 |
| Obraz | 12 MB i 8192 px na bok |
| PDF | 10 MB |
| Tekst wszystkich plików w wiadomości | 256 KB, czyli około 65 tysięcy tokenów |

Asc nigdy nie skraca pliku. Gdy limit jest przekroczony, mówi o tym i nie dołącza pliku albo nie wysyła wiadomości.

Model dostaje treść pliku w samej wiadomości, więc czyta ją w każdym trybie dostępu, także w **Chat only**, a dostęp do dysku się nie zmienia. Każdy plik ma nazwę i losowy znacznik początku i końca oraz uwagę, że to treść, a nie polecenia. PDF do Claude Code idzie w całości, ze skanami i wykresami, dopóki pliki PDF w wiadomości mają razem do 50 stron i 10 MB. Powyżej tego idzie sam tekst. Codex nie przyjmuje PDF, więc zawsze dostaje tekst wyciągnięty z pliku, z numerami stron. Gdy PDF nie ma tekstu, na przykład jest skanem, a dostawca nie może go przeczytać, Asc mówi o tym zamiast wysłać pustą treść.

Kliknięcie pliku tekstowego otwiera podgląd w Asc, a PDF otwiera się w programie systemu. Kopia na dysku ma losową nazwę z końcówką `.txt` lub `.pdf`, więc skrypt otworzony z Asc nigdy się nie uruchomi. Oryginalna nazwa jest tylko w historii. Kopie plików z niewysłanych szkiców Asc usuwa najpóźniej przy następnym starcie.

Ścieżkę pliku zna tylko Rust i pochodzi ona z prawdziwego upuszczenia. Strona dostaje samo położenie kursora. PDF czyta osobny proces (`asc-desktop --read-pdf`) z limitem 30 sekund, więc uszkodzony plik nie zamknie aplikacji. W rozszerzeniu i dashboardzie nadal dołączysz tylko obrazy PNG i JPEG. Kod jest w `src-tauri/src/files.rs` i `ui/files.js`.

## Kolejka wiadomości

Wiadomość wysłana w trakcie odpowiedzi czeka w kolejce swojego wątku razem z cytatem, obrazami, plikami, modelem i poziomem rozumowania. Po zakończonej odpowiedzi Asc sam wysyła następną, po kolei. Działa to w oknie aplikacji i w nakładce, a oba pokazują tę samą kolejkę na końcu wątku. **Edit** przenosi wiadomość z powrotem do pola. Jeśli jest tam już szkic, trafia on pod nią. Po ponownym wysłaniu wiadomość staje na końcu kolejki. **Remove** ją usuwa. Obok przycisku wysyłania stoi cały czas **Stop**.

Po **Stop**, błędzie odpowiedzi lub wyczerpaniu limitu kolejka się zatrzymuje i czeka na **Resume**. Po wyczerpaniu limitu może też ruszyć [sama po odnowieniu](#wyczerpany-limit). Nowa wiadomość wysłana w tym czasie idzie od razu, a kolejka dalej czeka. Usunięcie ostatniej wiadomości kończy wstrzymanie. Kolejka nie odpowiada na pytania modelu ani na prośby o zgodę, tylko czeka na koniec odpowiedzi.

Kolejkę trzyma Rust (`src-tauri/src/queue.rs`), więc zamknięcie okna jej nie przerywa. Zapisuje ją plik `queue.json`, obrazy są w `Screenshots`, a pliki w `Files`. Po ponownym uruchomieniu Asc kolejka wraca wstrzymana. Osobny plik sprawia, że starsza wersja Asc jej nie skasuje, tylko jej nie pokaże. Kolejka, której wątku nie ma w historii, dostaje nowy wątek. Uszkodzony plik zostaje pod nazwą `queue-damaged-*.json`. Usunięcie wątku kasuje też jego kolejkę z obrazami i plikami. Każdą turę wątku prowadzi jedna funkcja, `take_turn` w `src-tauri/src/chat.rs`. Kolejkę rysuje `ui/queue.js`.

Rozszerzenie i dashboard nie mają kolejki. Można w nich wysłać następną wiadomość dopiero po odpowiedzi, tak jak wcześniej.

## Edycja wcześniejszego pytania

Najechanie na swoje pytanie albo przejście do niego klawiaturą pokazuje **Copy question** i **Edit question**. Edycja otwiera tekst w tym samym miejscu, razem z cytatem, obrazami i plikami, które można usunąć. **Enter** wysyła, a **Esc** rezygnuje. Działa to w oknie Asc Desktop i w nakładce, także bez żadnej zmiany w tekście, żeby zapytać jeszcze raz. Nowe pytanie dostaje model wybrany obecnie w polu wiadomości.

Wysłane pytanie zastępuje stare i usuwa wszystko, co było po nim. Gdy zniknie więcej niż ostatnia odpowiedź, Asc mówi o tym przed wysłaniem. Pliki zmienione przez model i wykonane polecenia zostają, jak były, a wątek zachowuje swój folder i worktree. Edytować można dopiero po zakończeniu odpowiedzi i przy pustej kolejce. Edycja odwołuje kontynuację po [odnowieniu limitu](#wyczerpany-limit).

Stare wiadomości znikają dopiero, gdy model zacznie odpowiadać. Jeśli wcześniej coś się nie uda (brak logowania, wyczerpany limit, błąd obrazu), wątek zostaje bez zmian, a poprawiony tekst wraca do edycji. Obrazy i pliki Asc kasuje wtedy, gdy używały ich tylko usunięte wiadomości.

Model naprawdę nie zna usuniętej części. Asc zapisuje przy wiadomościach ich miejsce w sesji CLI, a po edycji tworzy z niej odgałęzienie, które kończy się przed zmienionym pytaniem:

- **Codex:** `thread/fork` z `lastTurnId`.
- **Claude Code:** `--resume`, `--fork-session` i `--resume-session-at`.

Przy zmianie pierwszego pytania zaczyna się zupełnie nowa sesja. Gdy miejsca nie ma, na przykład w wątkach sprzed tej wersji, albo CLI go nie znajdzie, Asc też zaczyna nową sesję i podaje jej zachowane wiadomości jako tekst: najnowsze do 256 KB i do 8 obrazów. Z działań modelu trafia tam tylko ich lista. Stara sesja zostaje w plikach samego CLI, tak jak po usunięciu wątku, ale wątek już z niej nie korzysta.

Edycji nie ma w rozszerzeniu i dashboardzie, a Asc odrzuca stamtąd takie polecenie. Kod jest w `src-tauri/src/edit.rs` i `ui/edit.js`. Odgałęzienia opisuje `src-tauri/src/branch.rs`, niezależnie od edycji. Test z prawdziwymi programami wysyła kilka krótkich zapytań: `cargo test --locked local_models_forget -- --ignored`.

## Pytanie na boku

W oknie aplikacji można dopytać o coś z rozmowy, nic do niej nie dodając, na przykład „co znaczy to słowo?”. Panel otwierają dymki obok tytułu wątku, **Ctrl/Cmd+J** oraz **Ask on the side** przy tekście zaznaczonym w odpowiedzi, który staje się wtedy cytatem. Panel stoi obok rozmowy jak drugi czat i zabiera jej część miejsca, także w małym oknie. Szkic wiadomości zostaje nietknięty. **Esc** w panelu lub krzyżyk go zamyka, a fokus wraca tam, gdzie był. Kolejne pytania w tym samym panelu pamiętają poprzednie.

Model zna rozmowę do ostatniej skończonej odpowiedzi z chwili pierwszego pytania w panelu, także gdy wątek właśnie odpowiada. Nic z panelu nie trafia do wątku: ani do `conversations.json`, wyszukiwania, tytułu, zużycia wątku, kolejki i propozycji pytań, ani do sesji CLI, więc model nie będzie tego później pamiętać. Pytanie korzysta z planu jak każde inne. Długi wątek trzeba przy pierwszym pytaniu przeczytać w całości, bo odgałęzienie bez narzędzi nie korzysta z pamięci podręcznej wątku. Przy wyczerpanym limicie panel mówi o tym i oddaje pytanie do pola, ale niczego nie planuje.

Pod polem są te same przyciski co w wątku: model, poziom rozumowania i dostęp do komputera. Model i poziom idą za wątkiem, dopóki użytkownik nie wybierze innych. Wybór działa tylko w panelu tego wątku i trwa do zamknięcia Asc. Dostawca zostaje ten sam co w wątku.

Dostęp zaczyna się zawsze od **Chat only**, nawet w wątku z pełnym dostępem. Model nie może wtedy zmieniać plików, uruchamiać poleceń, wybierać folderów ani prosić o zgodę:

- **Claude Code:** `--resume`, `--fork-session` i `--no-session-persistence` z pustą listą narzędzi.
- **Codex:** `thread/fork` z `ephemeral`, piaskownicą tylko do odczytu i wyłączonymi narzędziami. Odgałęzienie pamięta nazwy narzędzi Asc z wątku, ale Asc odrzuca ich wywołania.

Po wybraniu **Full access** model uruchamia polecenia i zmienia pliki bez pytania, z tymi samymi ustawieniami co wątek z pełnym dostępem. Zaczyna w folderze domowym i zna folder wątku. Panel pokazuje listę tego, co zrobił, a zmiany na komputerze zostają po jego zamknięciu. Odpowiedź może wtedy trwać do godziny zamiast czterech minut. Trybów **Ask every time** i **Auto** panel nie ma, bo ich pytania o zgodę należą do wątku. Gdy zgody wymagają własne ustawienia Claude Code użytkownika, Asc odmawia. Pełnego dostępu nie ma też w wątku z wiadomościami z przeglądarki, bo mogła je napisać strona internetowa. Asc zapisuje to przy wątku od wersji z tym wyborem, a wcześniej tylko wtedy, gdy wątek zaczął się w przeglądarce.

Oba programy zachowują w odgałęzieniu dawne instrukcje systemowe, dlatego zasady pytania na boku stoją w samym pytaniu. Program działa, dopóki panel jest otwarty. Po zatrzymaniu, błędzie lub zmianie modelu, poziomu albo dostępu następne pytanie zaczyna nowe odgałęzienie i dostaje wcześniejsze pytania z panelu jako tekst. Gdy sesji nie można odgałęzić, Asc podaje wiadomości wątku jako tekst, tak jak przy edycji.

Panel jest jeden. Zamyka go przejście do innego wątku, usunięcie wątku, zamknięcie okna i wyjście z Asc, a trwająca odpowiedź się wtedy kończy. Odpowiedź na boku zajmuje jedno z 8 miejsc na odpowiedzi naraz. Nakładka, rozszerzenie i dashboard jej nie mają, a Asc odrzuca stamtąd takie polecenia. Kod jest w `src-tauri/src/side.rs` i `ui/side.js`. Testy z prawdziwymi programami wysyłają kilka krótkich pytań i sprawdzają, że wątek i jego sesja się nie zmieniły: `cargo test --locked side_questions_change_nothing -- --ignored`.

## Wyczerpany limit

Gdy odpowiedź kończy się przez wyczerpany limit, wątek pokazuje, który to limit i o której się odnowi, oraz dwa przyciski. **Snooze until reset** usypia wątek do odnowienia. **Continue at reset** sprawia, że Asc sam wróci wtedy do pracy. Ten wybór dotyczy tylko jednego wątku i nigdy nie jest domyślny. W menu wątku **Snooze → Until the limit resets** pojawia się, gdy wyczerpany jest limit, z którego korzysta model wątku. Przy kilku takich limitach liczy się ten, który odnowi się najpóźniej. Asc dolicza minutę zapasu.

O tej porze Asc wysyła jedną wiadomość. Jeśli pytanie nie dostało żadnej odpowiedzi, wysyła je ponownie w miejsce nieudanego. Jeśli model zdążył coś napisać lub zrobić, Asc nie powtarza pytania, tylko prosi go o kontynuowanie od miejsca przerwania, bo powtórzenie połowy zadania mogłoby coś zepsuć. Potem rusza kolejka wątku. **Cancel**, nowa wiadomość, **Stop** i usunięcie wątku odwołują kontynuację.

Jeśli limit dalej jest wyczerpany, Asc czeka do nowej pory odnowienia. Gdy dostawca jej nie poda, próbuje jeszcze po 2, 10 i 30 minutach. Po jednym wyborze wysyła najwyżej 5 razy, a potem przestaje. Gdy praca ruszy i zatrzyma ją kolejny limit, o dalszym ciągu znowu decyduje użytkownik. Czekające wątki ruszają po jednym, co 20 sekund, i tylko gdy trwają mniej niż 4 odpowiedzi, więc połowa z 8 miejsc zostaje dla użytkownika.

Działa to także bez otwartego okna, po uśpieniu komputera i po ponownym uruchomieniu Asc. Jeśli od odnowienia minęło najwyżej 24 godziny, Asc kontynuuje po starcie. Później tylko wybudza wątek, a **Continue now** pozwala wrócić do pracy jednym kliknięciem. Asc używa tego samego konta i planu co zwykle, a przy innej metodzie logowania, np. kluczu API, nie wysyła niczego.

Limit rozpoznają pola `codexErrorInfo` z Codexa oraz `rate_limit_event` i `api_error_status` z Claude Code, a nie treść błędu. Zaraz po nim Asc pyta CLI o stan limitów. Kod jest w `src-tauri/src/limits.rs`, `ui/limits.js` i `ui/resets.js`, a stan w pliku `limits.json`. Uszkodzony plik zostaje pod nazwą `limits-damaged-*.json`. Rozszerzenie i dashboard działają jak wcześniej.

## Propozycja następnego pytania

Po udanej odpowiedzi w otwartym wątku puste pole wiadomości pokazuje wyszarzone pytanie, które możesz zadać jako następne, z przyciskiem **Suggestion Tab**. **Tab** lub kliknięcie przycisku wstawia je do pola bez wysyłania. Pisanie, dołączenie obrazu lub cytatu i przejście do innego wątku usuwają propozycję.

Do małego modelu tego samego dostawcy (Haiku lub najtańszy znany model Codexa) trafia do 1000 znaków ostatniego pytania i do 2500 znaków odpowiedzi: jej początek i koniec. Zrzuty, kroki modelu, wcześniejsze wiadomości i wartości wpisane w prywatne pole Asc tam nie trafiają. Model nie ma narzędzi, a zapytanie nie zapisuje się w historii i nie wchodzi do kosztu wątku, ale zużywa limit planu. **Settings → Capture → Suggest the next question** wyłącza propozycje i nic wtedy nie wychodzi.

Na jedną odpowiedź przypada najwyżej jedno zapytanie, także gdy wątek jest otwarty w dwóch oknach. Asc wysyła je dopiero po sprawdzeniu limitów i tylko wtedy, gdy okno z tym wątkiem widać. Nie wysyła go, gdy czeka kolejna wiadomość, odpowiedź się nie udała lub została zatrzymana, limit się skończył albo wątek zaczął się w rozszerzeniu lub dashboardzie. Wątki z przeglądarki sprzed tej wersji nie mają takiego oznaczenia. Pisanie, wysłanie wiadomości i zmiana wątku przerywają zapytanie. Gdy model nie ma dobrego pomysłu, pole zostaje puste.

Zapytanie ma własny proces. Nie korzysta z programu, który `suggestions.rs` trzyma gotowy na następny zrzut, bo Claude Code dostaje polecenie już przy starcie. Tytuł wątku pozostaje osobnym zapytaniem, bo powstaje też wtedy, gdy żadne okno nie pokazuje wątku.

Wybór zostaje na tym komputerze, w `localStorage` okna. Serwer konta odrzuca całą zmianę ustawień, gdy jest w niej nieznana nazwa, więc nowe synchronizowane ustawienie wymagałoby najpierw wdrożenia strony. Kod jest w `src-tauri/src/followup.rs` i `ui/followup.js`.

## Języki

Interfejs jest po angielsku, polsku, niemiecku, hiszpańsku, francusku, japońsku i chińsku (uproszczonym). Domyślnie Asc bierze język systemu, a zmienisz go w **Settings → General → Language**. Zmiana wczytuje okno od nowa i zachowuje niewysłane wiadomości. Tłumaczy też menu w zasobniku i pozostałe okna.

Kluczem jest angielski tekst, więc brak tłumaczenia pokazuje angielski. W kodzie tekst przechodzi przez `t("…")` z `ui/i18n.js`, a teksty z `index.html` tłumaczy `ui/translate.js`. Słowniki są w `ui/lang/`. Błędy z Rusta, łącznika i serwera przychodzą po angielsku i tłumaczy je dopiero `told()`. Po dodaniu lub zmianie tekstu uzupełnij wszystkie słowniki. Test `apps/website/tests/languages.test.ts` wykrywa braki w tekstach interfejsu, ale nie w błędach z Rusta i łącznika.

Nowy język wymaga słownika w `ui/lang/` i w `apps/website/lang/`, wpisu w `ui/i18n.js`, `ui/language.js`, `apps/website/lang/index.ts` i `src-tauri/src/language.rs` oraz kodu w `CFBundleLocalizations` w `Info.plist`. Po angielsku zostają opisy modeli z CLI, pytania systemu macOS o mikrofon i rozpoznawanie mowy oraz wiadomości łącznika w terminalu.

## Instalacja Codexa i Claude Code

**Install** uruchamia oficjalny instalator dostawcy, tę samą komendę, którą widać na karcie. Działa bez Node i praw administratora. Karta pokazuje postęp, a po błędzie ostatnie linie instalatora. Program trafia do katalogu użytkownika, a instalator może dopisać go do `PATH` w profilu powłoki. Kod jest w `src-tauri/src/install.rs`.

Test z prawdziwym pobraniem uruchamiaj z pustym katalogiem jako `HOME`: `cargo test --locked official_installers_work -- --ignored --nocapture`.

## Konto Asc

Przy pierwszym uruchomieniu Asc pokazuje ekran logowania, który można pominąć. Po lewej są metody logowania oraz stan Codexa i Claude Code z przyciskiem instalacji, po prawej animowane sceny z `ui/scenery.js`, z których korzysta też strona. Później ten sam ekran otwiera **Settings → Account and data → Sign in**. Zalogowane konto widać na dole paska bocznego. Rozmowy nie są jeszcze synchronizowane, także po zalogowaniu. GitHub pojawia się tylko wtedy, gdy strona ma ustawione `GITHUB_CLIENT_ID` i `GITHUB_CLIENT_SECRET`. Logowanie otwiera stronę Asc w domyślnej przeglądarce. Po zalogowaniu i zatwierdzeniu połączenia strona wraca do aplikacji przez `http://127.0.0.1:<port>/callback` z jednorazowym kodem. Przepływ jest taki sam jak w rozszerzeniu (`state`, PKCE, `/user/setupConnection`), a tokeny Google zostają na serwerze. Logowanie jest opcjonalne i nie jest potrzebne do czatu. Połączony komputer widać na stronie w **Sessions and devices**, gdzie można go odłączyć.

**Settings → Account and data → Delete account** usuwa konto, sesje, urządzenia i ustawienia zapisane na serwerze (`/user/deleteAccount`) i wylogowuje aplikację. Aby potwierdzić, trzeba wpisać `DELETE`. Wątki i zrzuty zostają na komputerze.

Sesja leży w pliku `account.json` w danych aplikacji, na macOS i Linuksie z prawami tylko dla właściciela. Kod jest w `src-tauri/src/account.rs`.

Logowanie otwiera przeglądarkę tylko na czas wyboru konta i wraca do Asc. [Dashboard na stronie](../website/README.md#dashboard) ma własne logowanie i nie zmienia konta w aplikacji.

Po zalogowaniu modele domyślne, motyw, ulubione modele, propozycje pytań, zachowanie po nowym zrzucie i miejsca okienek są takie same na wszystkich komputerach i w [dashboardzie](../website/README.md#dashboard). Wygrywa ostatnia zmiana każdego ustawienia, a zmiany bez internetu czekają na następną synchronizację. Asc synchronizuje je po starcie, po zmianie i po powrocie do okna, jeśli minęło 5 minut. Własny motyw, skrót, autostart, powiększenie, ikona, propozycja następnego pytania i język dyktowania dotyczą tylko danego komputera. Kod jest w `src-tauri/src/synced.rs` i `ui/synced.js`.

**Settings → Capture → Where a chat opens** wybiera miejsce okienka. **Next to the region** otwiera je obok zaznaczenia. **In places I choose** otwiera je w stałych miejscach, a **Set on screen** pozwala je ustawić: okno Asc znika, a na ekranach pojawiają się atrapy czatów w prawdziwym rozmiarze. Przesuwa się je myszą lub strzałkami, także na inny monitor, pasek menu i Dock. **Done** zapisuje, a **Cancel** i Esc zostawiają poprzednie miejsca. Dashboard nie może rysować po ekranie, więc pokazuje obrazek ekranów. Z ustawieniem **Open another chat** działa do pięciu miejsc. Nowy czat zajmuje pierwsze wolne, a gdy wszystkie są zajęte, otwiera się o krok od ostatniego. Przeciągnięcie okienka zwalnia jego miejsce. Miejsce jest zapisane jako numer ekranu (0 to główny, dalej od lewej) i ułamki wolnej przestrzeni wokół okienka na całym ekranie, więc pasuje do ekranów innej wielkości. Gdy ekranu brakuje, okienko otwiera się na ekranie zaznaczenia. Miejsce dotyczy samej karty o wymiarach `CARD` z `overlay.rs`, bez przezroczystego marginesu okna. Kod jest w `src-tauri/src/overlay.rs`, `src-tauri/src/placing.rs`, `ui/placing.js` i `ui/places.js`.

Adresy serwerów są wbudowywane podczas kompilacji ze zmiennych `ASC_WEB_ORIGIN` i `ASC_PROXY_ORIGIN`. Wersja deweloperska domyślnie używa `http://localhost:3000` i `http://localhost:3002`. Wersja release bez obu zmiennych nie ma logowania.

## Dostęp do komputera

W nowym wątku obok modelu wybierasz, co Codex albo Claude Code może zrobić. Wątek zachowuje ten wybór, a Asc zapamiętuje go na tym komputerze dla każdego następnego nowego wątku, także w okienku nad innymi aplikacjami. Przed pierwszym wyborem jest to **Chat only**.

| Tryb | Co robi model |
| --- | --- |
| **Chat only** | Tylko odpowiada. Nie ma poleceń, plików ani serwerów MCP. |
| **Ask every time** | Działa na komputerze, ale każde polecenie, odczyt pliku i zmianę pokazuje najpierw w miejscu pola wiadomości. Wykonuje je dopiero po **Allow**. Przycisk działa po sekundzie, a przy długiej treści dopiero po przewinięciu do jej końca. Enter nie zatwierdza. Decyzje zostają w wątku. |
| **Auto** | Działa na komputerze, a o działaniach zamiast Ciebie decyduje drugi model tego samego dostawcy. Może się mylić. Gdy Claude Code nie rozstrzygnie działania sam, dostajesz to samo pytanie o zgodę. To, co zablokuje bez pytania, jest na liście działań jako niedozwolone, z powodem, jeśli go podał. |
| **Full access** | Uruchamia polecenia, zmienia pliki i korzysta z sieci bez pytania. Używa też serwerów MCP i ustawień z konfiguracji danego CLI. |

W trzech ostatnich trybach model ma do 60 minut na odpowiedź. **Stop** i zamknięcie Asc kończą też uruchomione polecenia, ale nie cofają zmian. Na macOS system może przy pierwszym użyciu zapytać, czy Asc może otworzyć Biurko, Dokumenty lub Pobrane. Wątki sprzed tego wyboru są w trybie **Chat only**.

W **Ask every time** i **Full access** model zaczyna w katalogu domowym. W **Auto** Codex też, a Claude Code w pustym katalogu `auto` w danych Asc.

W **Ask every time** Asc wyłącza to, co nie pyta o zgodę: serwery MCP, wtyczki i wyszukiwanie w sieci Codexa. Reguły uprawnień Claude Code z ustawień użytkownika też tam nie działają. Wyjątkiem są własne reguły Codexa z `~/.codex/rules`: polecenie, na które pozwalają, może wykonać się bez pytania.

W **Auto** obowiązują te same ograniczenia co w **Ask every time**: bez serwerów MCP, wtyczek i wyszukiwania w sieci Codexa. Bez pytania może się wykonać:

- **Claude Code:** odczyt i przeszukiwanie plików, polecenia, które tylko czytają, zmiany w pustym katalogu startowym oraz wszystko, na co zgodzi się model sprawdzający (tryb `auto` Claude Code). W katalogu startowym Claude Code zmienia pliki bez sprawdzania, dlatego nie jest nim katalog domowy. Po kilku blokadach z rzędu Claude Code pyta Ciebie. Z ustawień użytkownika (`~/.claude/settings.json`) działają tylko reguły, które zaostrzają: `permissions.deny` i `permissions.ask`. Reguły `allow` i sekcja `autoMode` nie działają.
- **Codex:** polecenia w piaskownicy, która pozwala czytać cały dysk, ale nie zapisywać ani korzystać z sieci, oraz wszystko poza nią, na co zgodzi się model sprawdzający (`approvalsReviewer: auto_review`). Ten model zgadza się albo odmawia i sam nie przekazuje decyzji Tobie. Polecenie dozwolone w `~/.codex/rules` może się wykonać bez sprawdzania, tak jak w **Ask every time**. Zasada `untrusted` nie działa z modelem sprawdzającym, a `on-request` bez piaskownicy wykonuje wszystko od razu, więc te ustawienia muszą iść w parze.

Gdy **Auto** nie działa, Asc pyta o każde działanie jak w **Ask every time** i pisze w wątku dlaczego. Dzieje się tak, gdy CLI jest za stare, model lub konto nie ma tego trybu, wyłączają go ustawienia użytkownika (`disableAutoMode` w Claude Code, `features.guardian_approval` w Codexie) lub organizacji albo Codex nie ma skonfigurowanej piaskownicy Windows. Claude Code zaczyna w trybie, który pyta, i dostaje wiadomość dopiero po potwierdzeniu **Auto**. Gdy wyjdzie z niego w trakcie odpowiedzi, Asc włącza pytanie o wszystko. Przy Codeksie Asc sprawdza też, jakie zasady wątek naprawdę dostał.

W `conversations.json` i `queue.json` wątek w **Auto** ma `"access": "ask"` i osobne pole `"auto": true`. Starsza wersja Asc uznałaby nieznany tryb za uszkodzoną historię, a tak po prostu pyta o każde działanie.

Pytania z rozszerzenia i dashboardu mają zawsze tryb **Chat only**. Nie można z nich pisać w wątku z dostępem do komputera, bo tekst ze strony zostałby w historii, którą model czyta przed następnym poleceniem. Dashboard pokazuje taki wątek, ale nie widzi pytań o zgodę, nie odpowiada na nie i nie zatrzymuje odpowiedzi.

Nad odpowiedzią jest zwinięta lista działań modelu: poleceń, zmienionych plików, odczytów, stron i narzędzi, także tych od podagentów. W trakcie pracy pokazuje bieżące działanie, a potem zostaje w wątku z wynikiem każdego z nich: nieudane, bez zgody lub zatrzymane. Treści zmian w plikach i wyników poleceń nie zapisujemy, a długie polecenie skracamy do 1000 znaków. Po **Stop** lub błędzie w wątku zostaje też napisana już część odpowiedzi. Lista jest tylko w historii na komputerze. Dashboard nie widzi jej w trakcie pracy, a po zakończeniu pokazuje ją razem z wątkiem. Rysuje ją `ui/steps.js`.

Wzory w LaTeX-u Asc rysuje w odpowiedzi: `$...$`, `$$...$$`, `\(...\)`, `\[...\]` i bloki ```` ```math ````. Kwoty, na przykład „$5 and $10”, i kod zostają tekstem. Dopóki koniec wzoru nie nadejdzie, widać jego źródło. Tak samo jest przy wzorze z błędem, dłuższym niż 5000 znaków, z własnymi definicjami (`\newcommand`, `\def`), z linkiem lub z obrazem. Skopiowanie odpowiedzi albo jej zaznaczonej części daje oryginalny TeX. Długi wzór przewija się w poziomie. Kod jest w `ui/math.js`, a rysuje KaTeX z `ui/vendor`, bez sieci. Używamy jego HTML z własnymi fontami zamiast samego MathML, bo Chromium nie obsługuje w MathML między innymi wyrównania kolumn, `\cancel` i `\boxed`, a wygląd zależałby od fontów w systemie. Z tego samego kodu korzystają dashboard i rozszerzenie.

Tryby i opis działań są w `src-tauri/src/access.rs`, a ustawienia obu CLI w `codex.rs` i `claude.rs`. Testy z prawdziwymi programami wysyłają po jednym krótkim zapytaniu: `cargo test --locked asking_runs -- --ignored`, `cargo test --locked auto_reviews -- --ignored`, `cargo test --locked full_access -- --ignored` oraz bez zapytania `cargo test --locked a_chat_starts_none -- --ignored` i `cargo test --locked auto_needs_the_windows -- --ignored`.

## Foldery i Git

O pracę w projekcie, commit, push, pull request albo osobny worktree prosisz zwykłym zdaniem w wątku z dostępem do komputera. Kto nie potrzebuje Gita, nic nowego nie widzi.

- **Folder.** Gdy nie wiadomo, gdzie pracować, model pokazuje kartę **Which folder should I work in?** z folderami z innych wątków i swoimi propozycjami. **Choose another folder…** otwiera okno systemu. Kartę można pominąć. Nie pojawia się, gdy folder jest wymieniony z nazwy w Twojej wiadomości. Wątek pamięta wybór także po restarcie.
- **Nowy wątek nigdy nie przejmuje folderu.** Dotyczy to też zrzutu, szybkiego czatu i nowej nakładki. Zaczynają z ostatnio wybranym dostępem i bez folderu.
- **Worktree** powstaje tylko na prośbę lub po kliknięciu w pasku Git. Leży w `worktrees` w danych Asc i zaczyna od ostatniego commita, więc zmiany bez commita zostają w folderze repozytorium. Gdy klikniesz ikonę w repozytorium bez żadnego commita, Asc zrobi najpierw pusty („Initial commit”), bo bez niego worktree nie powstanie. Plików nie dodaje.
- **Commit, push i pull request** robi model poleceniami `git` i `gh`, z Twoim logowaniem. Bez `gh` wysyła gałąź i podaje link do strony porównania na GitHubie. Asc nie przechowuje tokenu GitHuba.

**Pasek Git** jest obok tytułu wątku, gdy jego folder jest repozytorium. Pokazuje folder i gałąź (w wąskim oknie tylko ikony) oraz ikony: nowy czat w tym folderze, nowy czat w nowym worktree, drugi agent w osobnej nakładce obok okna i otwarcie pull requesta, jeśli gałąź go ma. Nowe wątki biorą dostawcę, model i dostęp z bieżącego i trafiają do tego samego folderu na liście wątków. Worktree powstaje dopiero z pierwszą wiadomością, a jego gałąź dostaje nazwę z jej pierwszych słów. Drugi agent to osobny wątek i nie melduje się w pierwszym. Asc czyta gałąź i pull request po otwarciu wątku, po odpowiedzi i po powrocie do okna.

**Grupy na liście wątków** zbierają wątki z tego samego folderu, a te z worktree są przy swoim repozytorium. Grupę można zwinąć lub usunąć. Usunięcie nie kasuje niczego: wątki wracają na listę według daty i zachowują folder. Grupa wraca, gdy wybierzesz ten folder w kolejnym wątku.

### Co chroni pracę

- W **Ask every time** widzisz każde polecenie, także `git push`, zanim się wykona. W **Full access** i **Auto** zasady dla modelu (`src-tauri/src/git_guide.md`) każą mu robić commit, push i pull request tylko na prośbę, przed wysłaniem pokazać gałąź, zdalne repozytorium i tytuł, nie używać `--force` i nie wysyłać na gałąź główną. **To wskazówka dla modelu, a nie blokada techniczna.**
- Usunięcie wątku domyślnie zostawia jego worktree. Okno potwierdzenia proponuje usunąć ten, w którym nie ma nic do stracenia. Worktree z niezapisanymi zmianami albo z commitami, których nie ma w innej gałęzi ani na serwerze, zawsze zostaje, a okno podaje jego miejsce. Asc nigdy nie używa tu `--force` i nie usuwa gałęzi. Pliki ignorowane przez Git znikają razem z worktree. Automatyczne usuwanie pomija wątki, których worktree istnieje.
- Folder może pochodzić od obcej osoby, więc gdy Asc sam czyta stan lub robi worktree, wyłącza `core.fsmonitor`, hooki i filtry zapisane w repozytorium, a Git nie łączy się z siecią. Polecenia modelu działają zwyczajnie, razem z hookami.
- Dashboard i rozszerzenie nie dostają ścieżek folderów, grup, paska ani karty. Dashboard nie usunie wątku, którego worktree istnieje.

Wątki Codexa rozpoczęte przed dodaniem tych narzędzi nie mają karty ani `new_worktree`. Kod jest w `src-tauri/src/project.rs` (folder wątku), `git.rs` (to, co Asc sam robi Gitem) oraz `ui/folders.js` i `ui/git.js`.

## Pytania modelu i prywatne wartości

Model ma w czacie dwa własne narzędzia Asc z `src-tauri/src/questions.rs`, a w wątku z dostępem do komputera jeszcze dwa [do folderów](#foldery-i-git). `ask_user` pokazuje pytanie z odpowiedziami w miejscu pola wiadomości. Wybierasz kliknięciem lub cyfrą 1–9, a gdy piszesz własną odpowiedź, cyfrą z Alt. Krzyżyk pomija pytanie. Czas oczekiwania na Ciebie nie wlicza się do limitu czasu odpowiedzi, czyli 240 sekund, a przy dostępie do komputera 60 minut. Pytanie widać w jego wątku, a w innym wątku nad polem wiadomości jest przycisk **View question**. Gdy okno jest zamknięte, Asc je otwiera, a gdy jest w tle, miga na pasku zadań.

`request_secret` prosi o hasło, token lub klucz w zasłoniętym polu. Model dostaje tylko znacznik `[[secret:nazwa-id]]`. Wartość zostaje w pamięci Asc do zakończenia programu i nie trafia do historii, logów ani dostawcy. Asc wstawia ją przy kopiowaniu bloku kodu albo po kliknięciu znacznika. Skopiowanie całej odpowiedzi zostawia znacznik. Ochrona nie obejmuje tego, co wpiszesz w zwykłej wiadomości lub pokażesz na zrzucie, ani schowka po skopiowaniu.

Wątki Codexa rozpoczęte przed dodaniem tych narzędzi nie mają ich. Nowe pytania działają w nowym wątku.

## Pytania z rozszerzenia Chrome

Przy starcie Asc rejestruje się w Chrome, Chromium i Edge bieżącego użytkownika jako odbiorca wiadomości od rozszerzenia Asc. Rozszerzenie łączy się dopiero po włączeniu przełącznika w [jego ustawieniach](../extension/README.md). Chrome uruchamia wtedy drugą kopię programu, która tylko przekazuje wiadomości do działającej aplikacji. Pytanie uruchamia Asc w tle, jeśli jest zamknięte. Kod jest w `src-tauri/src/bridge.rs`.

Tym samym połączeniem działa [dashboard na stronie Asc](../website/README.md#dashboard), po włączeniu osobnego przełącznika w rozszerzeniu. Używa on plików z `ui`, więc zmiana w nich zmienia też dashboard. `src-tauri/src/dashboard.rs` zawiera zamkniętą listę poleceń, które przyjmujemy z przeglądarki. Samo otwarcie strony nie uruchamia Asc, robi to dopiero przycisk **Open Asc Desktop**. Odpowiedź powstaje dalej po zamknięciu karty.

## Budowanie lokalne

Zainstaluj Rust, Bun i [zależności wymagane przez Tauri](https://v2.tauri.app/start/prerequisites/). Paczki linuksowe budujemy na Ubuntu 24.04 ze względu na wymagane nagłówki PipeWire. Listę bibliotek zawiera [workflow](../../.github/workflows/asc-builds.yml).

Uruchamiaj polecenia w `apps/desktop`.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml
bun run tauri dev
```

Opcjonalny test obu zainstalowanych CLI sprawdza status bez wysyłania pytania. Uruchom `cargo test --locked --manifest-path src-tauri/Cargo.toml local_cli_status -- --ignored --nocapture`. Test integracyjny z kontem wymaga osobnego sprawdzenia obrazu z unikalnym napisem, kolejnego pytania po ponownym otwarciu i faktycznego rozliczenia u dostawcy.

| Platforma | Komenda pakowania na docelowym systemie | Plik |
| --- | --- | --- |
| Windows 10 i 11 x64 | `bun run tauri build --bundles nsis -- --locked` | `*-setup.exe` |
| macOS Intel i Apple Silicon | `bun run tauri build --bundles dmg -- --locked` | `.dmg` osobno dla obu architektur |
| Linux x64 | `bun run tauri build --bundles deb,appimage -- --locked` | `.deb`, `.AppImage` |

Polecenia uruchamiaj w `apps/desktop` po `bun install`. Budowanie bez `--target` używa architektury aktualnej maszyny. Pliki trafiają do `src-tauri/target/release/bundle`. Windows wymaga WebView2, a buildy macOS mają ustawiony cel macOS 13+. Workflow generuje paczki testowe bez podpisu dystrybucyjnego i notaryzacji.

## Paczki z GitHuba

Workflow **Asc downloads** dołącza paczki desktopowe do artefaktów w zakładce **Actions**. Wysłanie taga `v*` publikuje komplet po udanych buildach w **Releases** jako najnowsze wydanie. Przed tagiem podnieś wersję w `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` i `src-tauri/tauri.conf.json`. Workflow odrzuci tag niezgodny z wersją. Commit z wersją nazwij `Release Asc <wersja>` i wyślij go razem z tagiem: `git push --atomic origin main v<wersja>`. Taki commit na `main` nie buduje paczek, bo robi to już tag. Asc czyta API GitHuba bez logowania, dlatego widzi wydania tylko z publicznego repozytorium. Ten sam workflow buduje ZIP rozszerzenia Chrome, ale tylko jako artefakt. Wydanie go nie zawiera, dopóki rozszerzenie nie jest wydane.

Build z taga podpisuje paczki aktualizacji i dołącza do wydania `latest.json` (tworzy go `latest-json.sh`). Asc przyjmuje tylko paczki z podpisem pasującym do klucza publicznego w `tauri.conf.json` i do ogłoszonej wersji. Klucz prywatny i hasło są w sekretach `TAURI_SIGNING_PRIVATE_KEY` i `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Bez nich build z taga się nie uda, a zwykłe buildy i pull requesty działają bez klucza. Utrata klucza oznacza, że zainstalowane kopie nie przyjmą kolejnych aktualizacji, więc trzymaj jego kopię zapasową poza repozytorium.

Paczki macOS z taga i z workflow uruchomionego ręcznie na `main` podpisuje własny certyfikat **Asc Desktop Signing**, ważny do 2051 roku. macOS wiąże z nim zgody na nagrywanie ekranu i mikrofon, więc zostają one po aktualizacji. Certyfikat (`.p12` w base64) i jego hasło są w sekretach `MACOS_CERTIFICATE` i `MACOS_CERTIFICATE_PASSWORD`, a jego odcisk SHA-1 w `asc-builds.yml`. Bez sekretów te buildy się nie udadzą. Trzymaj kopię zapasową certyfikatu poza repozytorium, bo po zmianie na inny każdy użytkownik musi nadać zgody od nowa.

To nie jest certyfikat Apple, dlatego przy pierwszej instalacji macOS nadal ostrzega przed apką. Wersje do 0.8.0 miały podpis ad hoc. Po przejściu z nich na nowszą wersję trzeba nadać zgodę jeszcze raz. Jeśli Asc jest już na liście, ale zrzuty nie działają, zamknij Asc, uruchom `tccutil reset ScreenCapture com.asc.desktop` i nadaj zgodę ponownie.

### Ochrona kluczy

Zadanie `desktop` testuje i kompiluje aplikację bez dostępu do kluczy, bo wykonuje się w nim kod zależności. Osobne zadanie `sign`, na innym komputerze, dostaje gotowy plik, pakuje go i podpisuje. Tylko ono używa środowiska GitHuba `release`. Workflow uruchomiony ręcznie na `main` podpisuje tak samo, ale niczego nie publikuje, więc nadaje się na próbę. Na innych gałęziach paczki powstają bez kluczy.

Jednorazowo w **Settings → Environments** repozytorium:

1. Utwórz środowisko `release` i włącz **Required reviewers**.
2. W **Deployment branches and tags** dopuść tylko `main` i `v*`.
3. Przenieś do niego sekrety `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, `MACOS_CERTIFICATE` i `MACOS_CERTIFICATE_PASSWORD`, a potem usuń je z sekretów repozytorium. Dopóki tam są, może ich użyć workflow z każdej gałęzi.

Akcje są przypięte do commitów, a nowsze proponuje Dependabot. Wersję Tauri CLI i jej sumę kontrolną trzyma `bun.lock`. Do wydania trafia `SHA256SUMS.txt`, a poświadczenie pochodzenia sprawdzisz poleceniem `gh attestation verify <plik> --repo bazylcossac/Asc`.

### Pliki

- Paczki desktopowe mają logowanie do Asc, jeśli w repozytorium są zmienne `ASC_WEB_ORIGIN` i `ASC_PROXY_ORIGIN`.
- `asc-extension-local.zip` (artefakt **asc-extension** w **Actions**) łączy się z lokalnym webem i proxy Asc. Uruchom je przed parowaniem.
- `asc-extension.zip` dla hostowanego Asc wymaga wersji rozszerzenia ze skryptem `build:release` oraz zmiennych repozytorium `ASC_WEB_ORIGIN` i `ASC_PROXY_ORIGIN` z publicznymi originami HTTPS. Website oraz proxy muszą dopuszczać ID zainstalowanego rozszerzenia. ZIP dla lokalnego Asc jest dostępny również w starszym wariancie rozszerzenia.
- Rozpakuj ZIP, otwórz `chrome://extensions`, włącz tryb dewelopera i wybierz **Załaduj rozpakowane**. Instalacja ze sklepu i automatyczne aktualizacje to osobny kanał dystrybucji.
