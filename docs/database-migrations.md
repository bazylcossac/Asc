# Migracje bazy Asc

## Obecna baza

Asc używa bazy Neon. Vercel dodaje jej adres jako `ASC_DATABASE_DATABASE_URL`, a ta zmienna ma pierwszeństwo przed `DATABASE_URL`. Do migracji użyj adresu bez `-pooler`.

Wcześniejsza baza nie jest już używana. Dotyczył jej jednorazowy skrypt [upgrade-existing-asc.sql](sql/upgrade-existing-asc.sql). Nie uruchamiaj go na Neonie. Zostaje w repozytorium, bo korzystają z niego testy.

## Nowa baza albo baza zawierająca wyłącznie dawną tabelę `User`

Po ustawieniu `DATABASE_URL` w `apps/proxy/.env`:

```sh
bun run db:deploy
```

Pierwsza migracja pozostaje niezmieniona. Migracja `20261025180000_align_asc_schema` tworzy obecne tabele, indeksy i klucze obce oraz rekord `settings` z wyłączonym maintenance. Pola opcjonalne i unikalne identyfikatory odpowiadają Better Auth.

Profile z dawnej tabeli `User` są kopiowane do `user`, z zachowaniem ID, adresu email, nazwy, daty utworzenia i statusu premium. Oryginalna tabela pozostaje archiwum, opisanym w Prisma jako ignorowany model `legacyUser`. Zachowywała również dawne hasła, które usuwa dopiero migracja `20261227120000_drop_legacy_passwords`; nie były one automatycznie przypisywane do kont Better Auth, ponieważ ich format nie został potwierdzony. Archiwum nie jest dostępne w Prisma Client.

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

Jeśli wynik nie jest pusty, uzgodnij poprawne powiązanie tożsamości; migracja celowo przerwie się zamiast automatycznie scalać konta.

Better Auth ma wyłączony cookie cache i brak secondaryStorage, dlatego usunięcie rekordu sesji website blokuje kolejne użycie. Zmiana tej konfiguracji wymaga dostosowania usługi revoke do nowego magazynu. Szyfrowanie OAuth tokenów obowiązuje dla nowych zapisów; dawne tokeny providerów wymagają przeglądu/ponownego logowania przed użyciem funkcji dostępu do Google/GitHub API. Asc obecnie nie używa ich do inference.

## Ustawienia konta — 20261224120000_account_settings

Dodaje tabelę `accountSettings` z ustawieniami synchronizowanymi między dashboardem i Asc Desktop. Nie zmienia istniejących danych. Zastosuj ją przed wdrożeniem website i proxy. Bez tej tabeli odczyt i zapis ustawień zwraca błąd 503, a reszta działa bez zmian.

## Usunięcie dawnych haseł — 20261227120000_drop_legacy_passwords

Usuwa kolumnę `password` z archiwalnej tabeli `User`. Nic jej nie czyta, bo Asc loguje tylko przez Google i GitHub. Tej zmiany nie da się cofnąć, więc przed wdrożeniem sprawdź, czy kolumna nie jest jeszcze do czegoś potrzebna. Kod działa z nią i bez niej, więc kolejność wdrożenia nie ma znaczenia.

## Migracja bezpiecznego parowania

`20261025200000_secure_extension_pairing` dodaje jednorazowe granty PKCE, metadane sesji i historię zużytych refresh tokenów. Unieważnia wszystkie wcześniejsze sesje rozszerzenia (`connected=false`), zachowując rekordy i konta. Po migracji użytkownik musi połączyć rozszerzenie ponownie. Nie oznaczaj tej migracji jako wykonaną bez rzeczywistego zastosowania jej SQL. Wymagane jest wspólne wdrożenie nowego website, proxy i rozszerzenia; szczegóły w [opisie komunikacji](web-extension-security.md).
