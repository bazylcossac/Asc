# Website Asc

Next.js App Router. Z katalogu głównego monorepo:

```sh
bun run dev:website
bun run build:website
bun run --filter @asc/website start
```

Development działa na `http://localhost:3000`. Skopiuj `.env.example` do `.env`, jeśli konfiguracja lokalna nie istnieje. Better Auth korzysta z tej samej bazy PostgreSQL co proxy. Protokół komunikacji z rozszerzeniem pochodzi z `@asc/contracts`.

Pełna instrukcja: [README monorepo](../../README.md). Zachowano dotychczasowe notatki `bugs.md` i `todo.md`.
