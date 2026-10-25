# Import projektów do Asc

## Źródła

- `Desktop/projects/askme` → `apps/extension`.
- `Desktop/projects/askme-website` → `apps/website`.
- `Desktop/projects/askme-proxy` → `apps/proxy`.

Import objął bieżące pliki robocze, również lokalne zmiany rozszerzenia i ignorowany schemat/migracje Prisma. Oryginalne katalogi pozostały nietknięte. Historia Git źródłowych repozytoriów nie została włączona do historii Asc. Nie kopiowano ich `.git`, `node_modules`, buildów ani wygenerowanego klienta Prisma.

Zmieniono nazwy pakietów, branding strony i rozszerzenia, nazwę ikony, korzeń nakładki oraz wewnętrzny event inicjalizacji na Asc. Wartości komunikatów protokołu pozostają stabilne i mają jedno źródło w `@asc/contracts`. Istniejące identyfikatory w `chrome.storage` pozostawiono bez zmian.

Identyfikator zewnętrznego presetu `@preset/askme` pozostaje domyślny, ponieważ jego zmiana wymaga utworzenia/zmiany presetu w OpenRouter. Można go nadpisać przez `OPEN_ROUTER_PRESET`. Z nowym SDK używany jest równoważny zapis `model@preset/nazwa`. Usunięto zakodowaną domenę `wrap.website`; adresy pochodzą ze zmiennych środowiskowych.

## Znane ograniczenia odziedziczone po źródłach

- Jedyna istniejąca migracja SQL tworzy tabelę `User` z dawnymi polami (`username`, `password`, `premium`), a aktualny schemat Prisma opisuje m.in. tabele `user`, `account`, `session`, `extensionSession` i `settings`. Same migracje nie odtworzą więc obecnej bazy. Należy przygotować poprawny baseline na podstawie rzeczywistej bazy przed kolejnym wdrożeniem; nie wykonano żadnych operacji zmieniających dane.
- Zachowany kod rozszerzenia wysyła do `/openrouter/describe` `imageUrls` i oczekuje SSE, natomiast źródłowy backend przyjmuje `dataUrl` i zwraca JSON. To istniejąca rozbieżność API, do osobnego ujednolicenia przy dalszej pracy nad funkcjami. Import i aktualizacja SDK nie implementują nowego mechanizmu streamingu.
- Logowanie OAuth, parowanie urządzeń, płatności i zapytania AI wymagają osobnej weryfikacji z działającymi usługami. Poprawny build/typecheck nie potwierdza tych integracji.
- Podczas builda website Better Auth zgłaszał brak możliwości walidacji schematu/połączenia z obecną bazą. Build zakończył się poprawnie. Konfiguracja bazy i jej zgodność z Better Auth wymagają sprawdzenia przed uruchomieniem pełnego flow logowania.
- Zachowany adres Redis z lokalnej konfiguracji źródłowej zwracał `ENOTFOUND` przy uruchomieniu. Ustaw działający `REDIS_URL` w `apps/proxy/.env`; serwer HTTP uruchamia się także przy niedostępnym Redis.
- Dodatkowe istniejące notatki produktowe zachowano w `apps/website/bugs.md` i `apps/website/todo.md`.

## Walidacja importu

Sprawdzane lokalnie: instalacja Bun workspace z `--frozen-lockfile`, generacja klienta Prisma od zera, walidacja schematu, TypeScript i lint trzech aplikacji, build całości oraz watch bundli rozszerzenia. `bun run dev` uruchamia trzy aplikacje; website i `/health` backendu odpowiadają HTTP 200. Zweryfikowano również pliki wskazane w zbudowanym manifeście rozszerzenia. Nie uruchamiano migracji ani płatnych zapytań do modeli.
