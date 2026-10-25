# Migracje bazy Asc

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

`bun run test` uruchamia obie migracje na izolowanym PostgreSQL w pamięci (PGlite). Testy sprawdzają nową bazę, zachowanie starych danych i wycofanie zmian przy konfliktach email. Testy nie łączą się z bazą wskazaną w `.env`.
