# Asc. Od zaznaczenia ekranu do rozmowy

## Decyzja dla desktopu

Użytkownik najczęściej pracuje w innej aplikacji. Asc po włączeniu autostartu czeka w zasobniku. Główne okno otwiera się, gdy użytkownik chce zadać pytanie, wrócić do odpowiedzi lub zmienić ustawienia. Samo działanie w tle nie wymaga uruchomionego modelu ani ciągłego odczytywania ekranu.

**Za wysłanie i zapis odpowiada proces Rust.** Nakładka odpowiada za zaznaczenie, a okno rozmowy pozwala sprawdzić obraz, wybrać wątek i edytować pytanie. Jedna operacja wysłania trafia do Rust. Dzięki temu zamknięcie okna w trakcie odpowiedzi nie musi przerwać pracy, a nakładka i historia nie wysyłają dwóch zapytań.

| Zdarzenie | Co się dzieje | Co zostaje w historii Asc |
| --- | --- | --- |
| Skrót lub Capture | Asc pobiera klatkę ekranu pod kursorem. Użytkownik zaznacza fragment. | Nic. Pełna klatka jest tymczasowa. |
| Esc | Asc zwalnia klatkę i wraca do poprzedniego widoku. | Nic. |
| Zakończenie zaznaczenia | Do szkicu trafia wycinek. Można go usunąć, dopisać pytanie albo przenieść szkic do istniejącego wątku. | Nic. Niewysłane szkice żyją w pamięci otwartego okna. |
| Wyślij | Rust sprawdza dane, zapisuje pytanie i załącznik, uruchamia lokalny program dostawcy i przekazuje odpowiedź do okna. | Wątek, wycinek, wiadomości i identyfikator sesji. Błąd po zapisie zostawia oznaczoną próbę. |
| Zamknięcie okna | Proces w zasobniku może dokończyć odpowiedź. Ponowne otwarcie odczytuje stan z Rust. | Wysłane wiadomości pozostają. Zamknięcie okna usuwa niewysłane szkice. |
| Quit Asc | Aplikacja kończy działanie i anuluje aktywną odpowiedź. | Lokalna historia pozostaje na dysku. |

Nie zapisujemy ruchów kursora, kolejnych pozycji zaznaczenia, naciśnięć klawiszy ani anulowanych obrazów. Zrzut z pytaniem wychodzi do wybranego dostawcy po wysłaniu. Oficjalny klient dostawcy może też prowadzić własną historię sesji. Rozmowa lokalna oznacza lokalny zapis w Asc i uruchomienie CLI na urządzeniu. Model może działać zdalnie.

## Dwa wejścia do tej samej historii

**Chcę zapytać o ekran.** Skrót otwiera zaznaczenie. W nowej rozmowie widać duży podgląd i propozycje wyjaśnienia, przepisania lub tłumaczenia tekstu. Kliknięcie propozycji wypełnia pole. Użytkownik może zmienić treść przed wysłaniem. W otwartej rozmowie kolejny wycinek trafia do jej szkicu. W nowym wątku „Add to thread” pozwala wybrać starszą rozmowę. Wątki z własnym szkicem są chronione przed nadpisaniem.

**Szukam poprzedniej odpowiedzi.** Otwarcie z zasobnika daje dostęp do przypiętych i ostatnich wątków. Ctrl/Cmd+K przeszukuje tytuły i tekst wiadomości. Widać fragment trafienia, a Enter otwiera pierwszy wynik. Filtr z ikoną obrazu ogranicza listę do rozmów z załącznikami. Przeszukiwanie tekstu widocznego wyłącznie na obrazie wymagałoby osobnej funkcji OCR.

Wątek ma jednego dostawcę. Zmiana z Codexa na Claude Code wymaga nowej rozmowy. Pozwala to zachować kontekst sesji i uniknąć przekazania wcześniejszych zrzutów innemu dostawcy bez decyzji użytkownika. Połączenia pokazują stan lokalnego klienta i nazwę planu, kiedy ją zwraca. Dostawca ustala limity i sposób naliczenia użycia. Asc nie przełącza rozmowy automatycznie na płatne API. Szczegóły integracji zawiera [plan dostawców](desktop-and-provider-plans.md).

## Rozszerzenie i dashboard. Kolejny etap

Rozszerzenie powinno działać bez zainstalowanego desktopu. Po zaznaczeniu fragmentu strony ma pojawiać się przy nim mały panel z podglądem, pytaniem i wyborem rozmowy. Domyślna akcja tworzy nowy wątek. Rozwinięcie listy udostępnia wyszukiwanie, przypięte i ostatnie rozmowy. Po odpowiedzi można dopytać z kolejnym wycinkiem, zmienić nazwę, przypiąć rozmowę lub otworzyć cały wątek w dashboardzie. Esc najpierw zamyka rozwiniętą listę, następnie anuluje zaznaczenie. Zamykanie panelu po wysłaniu ma pozostawić odpowiedź dostępną w historii.

Dashboard ma powtarzać układ i zachowanie głównego okna desktopowego. Wspólne elementy to lista wątków, skróty w obrębie aplikacji, wyszukiwanie, podgląd załącznika, rozmowa i pole wiadomości. Po stronie przeglądarki odpadają przyciski systemowe okna, autostart i obsługa lokalnego CLI. Link do konkretnego wątku otwiera od razu tę rozmowę. Dostępne modele wynikają z uprawnień konta i połączeń obsługiwanych na danej platformie.

Wdrożono wariant lokalny: dashboard używa interfejsu desktopu i przez rozszerzenie pokazuje wątki zapisane na tym samym komputerze. [Opis i wymagania](../apps/website/README.md#dashboard). Dashboard bez Asc Desktop oraz linki do konkretnego wątku pozostają planem.

## Proponowana synchronizacja

1. **Rozszerzenie i dashboard.** Panel przekazuje zatwierdzoną wiadomość przez proces tła rozszerzenia do Asc Proxy. Serwer przyjmuje ją raz, zapisuje stan i obsługuje odpowiedź niezależnie od czasu życia karty. Dashboard korzysta z tej samej historii konta. Zamknięcie karty i ponowne połączenie powinny odtwarzać wynik bez ponownego naliczenia zapytania.
2. **Desktop.** Historia lokalnych agentów pozostaje na urządzeniu. Synchronizacja z kontem wymaga osobnego wyboru, w tym decyzji o przesyłaniu obrazów. Nie przekazujemy do synchronizacji poświadczeń CLI ani identyfikatorów lokalnych sesji dostawców. Odczyt kopii wątku na innym urządzeniu nie gwarantuje wznowienia lokalnej sesji.
3. **Wspólny kontrakt.** Stałe identyfikatory wątku, wiadomości i operacji wysłania, źródło wiadomości, dostawca, czas aktualizacji i stan odpowiedzi. Powtórzenie operacji po zerwaniu połączenia zwraca istniejący wynik. Zmiana nazwy lub przypięcie są osobnymi operacjami. Przed synchronizacją trzeba ustalić rozwiązywanie konfliktów, okres przechowywania obrazów i usuwanie kopii na urządzeniach.
4. **Opcjonalny most lokalny.** Dopiero gdy użytkownik wybierze połączenie z desktopem, rozszerzenie może zlecić wysyłkę lokalnemu procesowi przez Native Messaging. Dla tej wiadomości działa tylko jedna ścieżka. Gdy desktop jest niedostępny, użytkownik może świadomie wybrać innego dostawcę.

Most lokalny działa dla pytań z rozszerzenia i dla dashboardu. Synchronizacja i serwerowa obsługa historii pozostają planem.
