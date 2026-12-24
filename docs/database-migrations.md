# Migracje bazy Asc

## Obecna baza Supabase Asc — aktualizacja istniejącego schematu

Przed aktualizacją odczytowy preflight potwierdził starszy schemat bez `_prisma_migrations` oraz brak pól i tabel wymaganych przez aktualny kod.

Plik [upgrade-existing-asc.sql](sql/upgrade-existing-asc.sql) wykonano na potwierdzonej przez właściciela bazie Supabase Asc 26 października 2026 r. w jednej transakcji. Nie uruchamiać go ponownie. Zachowano profile, konta OAuth i sesje website; stare sesje rozszerzenia bez `generation` odłączono i wymagają ponownego parowania. Utworzono też puste tabele `User` i `device`.

Preflight nie wykazał duplikatów email, tokenów sesji ani `(providerId, accountId)`. Trzy lokalne testy na odtworzonym schemacie sprawdzają zachowanie danych, nowe parowanie i rollback całej aktualizacji przy konfliktach. Fixture zawiera wyłącznie definicje tabel, bez danych z Supabase.

Przed zmianą utworzono lokalną szyfrowaną kopię danych sześciu istniejących tabel i schematu oraz sprawdzono ich odtworzenie w PGlite; klucz jest chroniony przez Windows DPAPI bieżącego użytkownika. To nie jest pełny backup zarządzanego projektu Supabase. Po zatwierdzeniu transakcji Prisma wykazała pustą różnicę schematu, a cztery migracje zarejestrowano jako baseline przez `prisma migrate resolve --applied`; nie zostały one wykonane historycznie w tej bazie. Połączenie administracyjne wymaga weryfikacji certyfikatu CA.

Istniejąca tabela `settings` była pusta. Baseline nie wykonuje seedów z historycznych migracji, dlatego endpoint maintenance zwraca obecnie `true`; wymaga to osobnej decyzji i konfiguracji przed korzystaniem z funkcji AI.

## Nowa baza albo baza zawierająca wyłącznie dawną tabelę `User`

Po ustawieniu `DATABASE_URL` w `apps/proxy/.env`:

```sh
bun run db:deploy
```

Pierwsza migracja pozostaje niezmieniona. Migracja `20261025180000_align_asc_schema` tworzy obecne tabele, indeksy i klucze obce oraz rekord `settings` z wyłączonym maintenance. Pola opcjonalne i unikalne identyfikatory odpowiadają Better Auth.

Profile z dawnej tabeli `User` są kopiowane do `user`, z zachowaniem ID, adresu email, nazwy, daty utworzenia i statusu premium. Oryginalna tabela pozostaje archiwum, opisanym w Prisma jako ignorowany model `legacyUser`. Zachowuje również dawne hasła; nie są one automatycznie przypisywane do kont Better Auth, ponieważ ich format nie został potwierdzony. Archiwum nie jest dostępne w Prisma Client.

Migracja jest transakcyjna. Jeśli stare konta mają powtarzające się adresy email, migracja wycofa wszystkie swoje zmiany. Konflikty trzeba uzgodnić przed ponownym wdrożeniem; kont nie wolno automatycznie scalać ani usuwać.

## Istniejąca baza z obecnymi tabelami aplikacji

Stary projekt mógł tworzyć tabele poza historią migracji. W takiej bazie nie należy wykonywać migracji tworzącej te same tabele ponownie.

1. Przygotuj kopię bazy i sprawdź historię oraz różnice schematu. Poniższe polecenia są tylko do odczytu; uruchom je w `apps/proxy`:

   ```sh
   bunx prisma migrate status
   bunx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
   ```

2. Przejrzyj wynikowy SQL i uzgodnij zmiany na kopii bazy, uwzględniając istniejące konta, indeksy, brakujące pola oraz archiwum `User`. Sprawdź dane profili przed oznaczeniem migracji jako wykonanej.

3. Dopiero po potwierdzeniu zgodności schematu i danych zapisz baseline. Wykonaj `resolve` wyłącznie dla migracji, których jeszcze nie ma jako poprawnie wykonanych w `_prisma_migrations`:

   ```sh
   bunx prisma migrate resolve --applied 20260104150123_add_user_schema
   bunx prisma migrate resolve --applied 20261025180000_align_asc_schema
   ```

`migrate resolve` zapisuje historię; nie tworzy tabel i nie kopiuje danych. Samo wykonanie tych poleceń nie naprawia bazy.

## Weryfikacja w repozytorium

`bun run test` uruchamia migracje na izolowanym silniku PostgreSQL w pamięci (PGlite). Testy sprawdzają nową bazę, zachowanie starych danych, wycofanie zmian przy konfliktach email i SQL nowego parowania. Testy nie łączą się z bazą wskazaną w `.env` i nie zastępują weryfikacji blokad na docelowym PostgreSQL.

## Sesje i urządzenia konta — 20261026120000_account_sessions

Przed uruchomieniem nowej wersji website/proxy zastosuj tę migrację na stagingu, a potem wdrażaj oba serwery razem. Dodaje etykietę, ostatnią aktywność i znacznik revoke instalacji, powiązanie kodu parowania z sesją website (`ON DELETE CASCADE`), tabelę `rateLimit` wymaganą przez bazowy limiter Better Auth i unikalny klucz `(providerId, accountId)` tożsamości OAuth. Lista konta pokazuje wyłącznie ID i metadane — żadnych tokenów.

Przed migracją sprawdź duplikaty samym zapytaniem do odczytu:

```sql
SELECT "providerId", "accountId", COUNT(*)
FROM account GROUP BY "providerId", "accountId" HAVING COUNT(*) > 1;
```

Jeśli wynik nie jest pusty, uzgodnij poprawne powiązanie tożsamości; migracja celowo przerwie się zamiast automatycznie scalać konta. Na obecnej bazie Asc równoważny schemat wdrożono przez opisany wyżej skrypt i baseline.

Better Auth ma wyłączony cookie cache i brak secondaryStorage, dlatego usunięcie rekordu sesji website blokuje kolejne użycie. Zmiana tej konfiguracji wymaga dostosowania usługi revoke do nowego magazynu. Szyfrowanie OAuth tokenów obowiązuje dla nowych zapisów; dawne tokeny providerów wymagają przeglądu/ponownego logowania przed użyciem funkcji dostępu do Google/GitHub API. Asc obecnie nie używa ich do inference.

## Ustawienia konta — 20261224120000_account_settings

Dodaje tabelę `accountSettings` z ustawieniami synchronizowanymi między dashboardem i Asc Desktop. Nie zmienia istniejących danych. Zastosuj ją przed wdrożeniem website i proxy. Bez tej tabeli odczyt i zapis ustawień zwraca błąd 503, a reszta działa bez zmian.

## Migracja bezpiecznego parowania

`20261025200000_secure_extension_pairing` dodaje jednorazowe granty PKCE, metadane sesji i historię zużytych refresh tokenów. Unieważnia wszystkie wcześniejsze sesje rozszerzenia (`connected=false`), zachowując rekordy i konta. Po migracji użytkownik musi połączyć rozszerzenie ponownie. Nie oznaczaj tej migracji jako wykonaną bez rzeczywistego zastosowania jej SQL. Wymagane jest wspólne wdrożenie nowego website, proxy i rozszerzenia; szczegóły w [opisie komunikacji](web-extension-security.md).
