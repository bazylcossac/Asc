# Asc

Monorepo aplikacji Asc: rozszerzenie przeglądarkowe, strona internetowa i backend API. Zarządzanie pakietami i skryptami odbywa się przez **Bun workspaces**, z jednym `bun.lock` w katalogu głównym.

## Struktura

```text
apps/
  extension/   # React + Vite, rozszerzenie Chrome Manifest V3
  desktop/     # Rust + Tauri, zaznaczanie ekranu i rozmowy z Codexem
  website/     # Next.js App Router, strona i panel użytkownika
  proxy/       # Bun + Hono, API, OpenRouter i Prisma/PostgreSQL
packages/
  contracts/   # Wspólny protokół komunikacji website–extension
```

Pakiety workspace mają nazwy `@asc/extension`, `@asc/website`, `@asc/proxy` i `@asc/contracts`.

[Asc Desktop i paczki z GitHuba](apps/desktop/README.md) opisuje kompilację aplikacji na Windows, macOS i Linux oraz instalację rozszerzenia z ZIP.

## Wymagania

- Bun 1.3.11 lub nowszy; lockfile przygotowano w 1.3.11.
- Node.js co najmniej 22.12; projekt sprawdzono na Node.js 24.12.
- PostgreSQL dla backendu i Better Auth oraz Redis dla backendu.
- Własna konfiguracja OAuth i OpenRouter do sprawdzenia logowania i zapytań AI.

## Instalacja i konfiguracja

Uruchamiaj instalację z katalogu głównego:

```sh
bun install
```

Instalacja automatycznie generuje klienta Prisma z `apps/proxy/prisma/schema.prisma`. Nie zmienia bazy danych.

Każda aplikacja ma własny plik `.env`. Jeśli go brakuje, skopiuj `.env.example` z tego samego katalogu i uzupełnij wartości. Website i proxy muszą wskazywać tę samą bazę PostgreSQL. Pliki `.env` są ignorowane w Git; przykłady są wersjonowane. Podczas importu zachowano istniejące lokalne pliki `.env`.

Adresy lokalne:

- Website: `http://localhost:3000`.
- Proxy: `http://localhost:3002`; port można zmienić przez `PORT`.
- Podgląd samego interfejsu rozszerzenia: `http://localhost:3001` (osobny skrypt `dev:popup`, wymaga API Chrome do funkcji rozszerzenia).

`NEXT_PUBLIC_BASE_URL` to publiczny adres strony, `NEXT_PUBLIC_BASE_PROXY_URL` to publiczny adres API, a `BASE_PROXY_URL` pozwala wskazać osobny adres API dla wywołań serwerowych. `VITE_PROXY_BASE_URL` ustawia API w rozszerzeniu. Publiczne adresy są wbudowywane podczas builda — po ich zmianie przebuduj aplikację.

## Development

```sh
bun run dev
```

Uruchamia website, proxy i trzy procesy obserwujące bundlowanie rozszerzenia. Można też uruchamiać aplikacje osobno:

```sh
bun run dev:website
bun run dev:proxy
bun run dev:extension
```

Po pierwszym buildzie/watchu otwórz `chrome://extensions`, włącz tryb dewelopera i załaduj rozpakowane rozszerzenie z **`apps/extension/dist`**. Po przebudowie odśwież rozszerzenie i kartę strony. Watch generuje pliki; nie przeładowuje rozszerzenia automatycznie.

## Weryfikacja i build

```sh
bun run test          # Testy kontraktu AI, parowania i migracji na izolowanej bazie
bun run check         # TypeScript dla aplikacji i ESLint
bun run db:validate   # Poprawność schematu Prisma, bez migracji bazy
bun run build         # Prisma client, backend, rozszerzenie, website
```

Dostępne są też `build:website`, `build:extension` i `build:proxy`. Backend powstaje w `apps/proxy/dist`, rozszerzenie w `apps/extension/dist`, a website w `apps/website/.next`.

Uruchomienie produkcyjne po buildzie:

```sh
bun run --filter @asc/website start
bun run --filter @asc/proxy start
```

Backend jest uruchamiany przez Bun bezpośrednio z TypeScript; skrypt `build:proxy` dodatkowo sprawdza bundlowanie. Endpoint `GET /health` potwierdza działanie serwera HTTP, bez sprawdzania bazy i Redis.

## Baza danych

Schemat i istniejące migracje znajdują się w `apps/proxy/prisma` i są wersjonowane. W starym projekcie cały ten katalog był ignorowany.

```sh
bun run db:generate
bun run db:studio
```

Nową bazę lub bazę ze starą tabelą `User` przygotowuje `bun run db:deploy`. Dodatkowa migracja tworzy obecny schemat, kopiuje profile i zachowuje starą tabelę jako archiwum. Bazę z już istniejącymi tabelami obecnej aplikacji trzeba najpierw porównać ze schematem i uzgodnić baseline. Instrukcja: [migracje bazy](docs/database-migrations.md). Import i build nie zmieniają bazy danych.

## Wersje zależności

Zależności bezpośrednie zaktualizowano i przypięto do konkretnych wersji z rejestru npm z dnia 2026-10-25. Główne wersje: Next.js **16.4.3**, React **19.3.1**, Vite **8.3.5**, Hono **4.13.14**, Prisma **7.10.1**.

TypeScript **6.0.3**, ESLint **9.39.5** i Babel **7.29.7** pozostają na najnowszych zgodnych liniach, ponieważ narzędzia lintowania/kompilatora React nie wspierają jeszcze wszystkich nowszych wydań. Prisma CLI, client i adapter mają wspólną stabilną wersję; tag `latest` CLI wskazywał na wydanie 8 RC.
