# Backend Asc

Bun + Hono, PostgreSQL/Prisma, Redis i OpenRouter. Z katalogu głównego:

```sh
bun run dev:proxy
bun run build:proxy
bun run --filter @asc/proxy start
```

Domyślny port to `3002`, konfigurowany przez `PORT`. `GET /health` sprawdza serwer HTTP. Konfiguracja lokalna znajduje się w `.env`; wzór w `.env.example`.

Schemat oraz stare migracje są w `prisma/`. Klient w `generated/prisma` powstaje po `bun install` lub `bun run db:generate`. Przed uruchomieniem migracji przeczytaj [notatki migracji](../../docs/migration-notes.md): zachowana historia SQL nie odpowiada obecnemu schematowi.

Pełna instrukcja: [README monorepo](../../README.md).
