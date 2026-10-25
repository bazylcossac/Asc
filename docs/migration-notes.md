# Import projektów do Asc

## Źródła

- `Desktop/projects/askme` → `apps/extension`.
- `Desktop/projects/askme-website` → `apps/website`.
- `Desktop/projects/askme-proxy` → `apps/proxy`.

Import objął bieżące pliki robocze, również lokalne zmiany rozszerzenia i ignorowany schemat/migracje Prisma. Oryginalne katalogi pozostały nietknięte. Historia Git źródłowych repozytoriów nie została włączona do historii Asc. Nie kopiowano ich `.git`, `node_modules`, buildów ani wygenerowanego klienta Prisma.

Zmieniono nazwy pakietów, branding strony i rozszerzenia, nazwę ikony, korzeń nakładki oraz wewnętrzny event inicjalizacji na Asc. Wartości komunikatów protokołu pozostają stabilne i mają jedno źródło w `@asc/contracts`. Istniejące identyfikatory w `chrome.storage` pozostawiono bez zmian.

Identyfikator zewnętrznego presetu `@preset/askme` pozostaje domyślny, ponieważ jego zmiana wymaga utworzenia/zmiany presetu w OpenRouter. Można go nadpisać przez `OPEN_ROUTER_PRESET`. Z nowym SDK używany jest równoważny zapis `model@preset/nazwa`. Usunięto zakodowaną domenę `wrap.website`; adresy pochodzą ze zmiennych środowiskowych.

## Poprawki po przeglądzie importu

- Wspólny kontrakt `@asc/contracts` obejmuje zapytania AI: rozszerzenie przesyła `imageUrls` przez service workera i odbiera JSON. Proxy obsługuje wszystkie obrazy oraz starszy parametr `dataUrl`.
- Ręczne parowanie w Credentials korzysta z tokenu setup. Błędy serwera i zapisu są wyświetlane użytkownikowi, istniejący identyfikator urządzenia i ustawienia są zachowywane. Ponowne parowanie aktualizuje sesję tego samego urządzenia.
- Endpoint maintenance zachowuje wartość `false` z bazy i odświeża cache po 15 minutach.
- Migracja `20261025180000_align_asc_schema` uzupełnia schemat, kopiuje stare profile i pozostawia tabelę `User` jako archiwum. Historia pierwszej migracji nie została zmieniona. Zasady wdrożenia i baseline istniejącej bazy opisuje [instrukcja migracji](database-migrations.md).

## Integracje wymagające działających usług

- Logowanie OAuth, parowanie z rzeczywistą bazą, płatności i zapytania AI wymagają działającej konfiguracji usług. Testy lokalne używają atrap modelu i API Chrome oraz izolowanego PostgreSQL w pamięci.
- Website zgłaszał brak możliwości walidacji schematu/połączenia z lokalnie skonfigurowaną bazą. Poprawki schematu nie wykonują automatycznie migracji tej bazy. Build może zakończyć się poprawnie mimo niedostępnego połączenia.
- Zachowany adres Redis z lokalnej konfiguracji źródłowej zwracał `ENOTFOUND`. Ustaw działający `REDIS_URL` w `apps/proxy/.env`; serwer HTTP uruchamia się także przy niedostępnym Redis.
- Dodatkowe notatki produktowe zachowano w `apps/website/bugs.md` i `apps/website/todo.md`.

## Walidacja importu

Sprawdzane lokalnie: instalacja Bun workspace z `--frozen-lockfile`, generacja klienta Prisma od zera, walidacja schematu, TypeScript i lint trzech aplikacji, build całości oraz watch bundli rozszerzenia. `bun run dev` uruchamia trzy aplikacje; website i `/health` backendu odpowiadają HTTP 200. Zweryfikowano również pliki wskazane w zbudowanym manifeście rozszerzenia. Nie uruchamiano migracji ani płatnych zapytań do modeli.
