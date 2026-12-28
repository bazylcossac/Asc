# Backend Asc

Bun + Hono, PostgreSQL/Prisma i OpenRouter. Z katalogu głównego:

```sh
bun run dev:proxy
bun run build:proxy
bun run --filter @asc/proxy start
```

Domyślny port to `3002`, konfigurowany przez `PORT`. `GET /health` sprawdza serwer HTTP. Konfiguracja lokalna znajduje się w `.env`; wzór w `.env.example`.

Na produkcji nie ma osobnego serwera proxy. Website obsługuje `/user/*` i `/settings/*` tym samym kodem (`apps/website/utils/device-api.ts`), więc `ASC_WEB_ORIGIN` i `ASC_PROXY_ORIGIN` w zmiennych repozytorium to ten sam adres. `/openrouter` jest wyłączone, dopóki nie ma limitów kosztów. Dlatego website importuje `app.ts`, w którym tej trasy nie ma, a `proxy.ts` uruchamia osobny serwer i dopiero on ją dodaje.

Limity zapytań są w `lib/rate-limit.ts`: 300 na minutę z jednego adresu, 60 na minutę dla parowania i odświeżania sesji, 60 zapisów ustawień na minutę na konto oraz 10 pytań na minutę i 200 na dobę na konto. Liczniki są w pamięci procesu, więc na Vercelu każda instancja liczy osobno. To hamulec dla pojedynczego nadużycia, a nie twardy limit. Twardy ustaw w zaporze Vercela. Adres klienta pochodzi z `x-real-ip` tylko na Vercelu, bo gdzie indziej ten nagłówek może wpisać każdy.

Schemat i migracje są w `prisma/`. Klient w `generated/prisma` powstaje po `bun install` lub `bun run db:generate`. Migracja uzupełniająca tworzy obecny schemat i zachowuje dawne dane. Przed wdrożeniem na istniejącą bazę przeczytaj [instrukcję migracji](../../docs/database-migrations.md).

`POST /openrouter/describe` przyjmuje `{ query, imageUrls, websiteUrl? }` i zwraca JSON `{ message: { content } }`. Starszy parametr `dataUrl` nadal działa jako pojedynczy obraz. Adres strony jest dodawany do pytania jako odnośnik; backend nie pobiera automatycznie zawartości strony.

Pełna instrukcja: [README monorepo](../../README.md).
