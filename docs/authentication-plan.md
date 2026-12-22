# Plan logowania i kont Asc

Aktualizacja 2026-10-29: ekran rozszerzenia rozpoczyna parowanie w zwykłej karcie Asc. Zastępuje to używane wcześniej okno `launchWebAuthFlow`, które w zgłoszeniu z Helium kończyło się `AUTH_WINDOW_LOAD_FAILED`. Zachowano jawne potwierdzenie konta, PKCE, jednorazowy grant i sesje per instalacja. Powrót przez `runtime.sendMessage` jest związany z originem i ID karty; verifier pozostaje w prywatnym `storage.session`. Szczegóły i ograniczenia są w [opisie protokołu](web-extension-security.md). Test integracyjny obejmuje zgodę website, restart koordynatora workera, zewnętrzne RPC, rzeczywistą wymianę SQL na PGlite i weryfikację tokenu. Pełna próba w Helium nadal wymaga potwierdzenia użytkownika.

## Stan implementacji po tym planie — 2026-10-26

Aktualizacja środowiska lokalnego: użytkownik potwierdził projekt Supabase Asc i podał CA `prod-ca-2021.crt`. Certyfikat podłączono w lokalnych `.env` website/proxy; oba połączenia przechodzą weryfikację TLS. Starszy schemat zaktualizowano po zatwierdzeniu i zapisano baseline; szczegóły oraz ograniczenia kopii w [migracjach](database-migrations.md). Pełne E2E Google OAuth i parowania w przeglądarce wymaga jeszcze weryfikacji z użytkownikiem.

- Better Auth 1.7.13 jest już przypiętą najnowszą wersją `latest` stable; 1.8 jest beta. Rejestr, changelog, `bun outdated` i `bun audit` sprawdzono; audyt nie wykazał znanych podatności.
- Wdrożono `/dashboard/settings#sessions`: lista własnych sesji website i instalacji, revoke jednej sesji oraz odłączenie wszystkich rozszerzeń/pozostałych przeglądarek z zachowaniem bieżącej sesji website. Odpowiedzi nie ujawniają bearer tokenów.
- Extension pokazuje stan niezalogowania i przycisk przejścia na Asc. Przed inference backend wymaga sesji. Po OAuth `/auth/complete` wysyła natychmiast `asc.website.signed-in` do allowlistowanego rozszerzenia, po czym wraca do bezpiecznego `returnTo`. Jest to powiadomienie bez tokenu/userId/email, nie uprawnienie do zmiany konta. Extension otwiera prywatną stronę konta; jawna zgoda i PKCE są zachowane.
- Wdrożono cookies HttpOnly/Secure/SameSite, origin allowlistę, wyłączony cookie cache, szyfrowanie tokenów OAuth, jawne reguły account linking i limiter Better Auth w PostgreSQL. Logi auth odrzucają treści błędów providerów/bazy.
- Każdy nowy grant website jest związany z sesją, z której go wydano. Revoke tej sesji unieważnia oczekujący grant; wcześniej zaakceptowana instalacja zachowuje własną sesję do osobnego revoke. Naprawiono również access TTL przy końcu 30-dniowego życia sesji.
- Wymagana migracja: `20261026120000_account_sessions`, opisana w [migracjach](database-migrations.md). Nie wykonano jej na bazie produkcyjnej ani bazie z `.env`.
- Pozostaje skonfigurowanie i E2E prawdziwego Google OAuth na domenie staging/production oraz w zainstalowanym rozszerzeniu Chrome. Nie zastępują tego testy z PGlite i atrapami Chrome. Deploy musi sanitizować nagłówki IP z zaufanego reverse proxy, na których opiera się limiter.
- Walidacja implementacji: 72 testy / 0 błędów, typecheck i lint bez ostrzeżeń, walidacja Prisma, build proxy i extension; build website wykonano z jawną testową konfiguracją HTTPS i syntetycznymi sekretami. Domyślny build produkcyjny odrzuci lokalne HTTP origins, zgodnie z regułą fail-fast. Potwierdzono HTTP 503 bez szczegółów bazy dla dashboardu i endpointu sesji przy celowo niedostępnej bazie. W paczkach klienckich nie znaleziono wartości testowych sekretów ani implementacji konfiguracji serwerowej Asc. Better Auth zawiera w kliencie ogólny helper z nazwą `BETTER_AUTH_SECRET`, bez wartości środowiskowej; sama nazwa nie oznacza ujawnienia sekretu.

Poniżej pozostawiono analizę i pierwotny plan jako kontekst; powyższy stan opisuje bieżącą implementację.

**Stan analizy:** 2026-10-26  
**Zakres:** logowanie website, połączenie rozszerzenia z kontem Asc, wiele przeglądarek/komputerów, sesje i odwoływanie dostępu.  
**Rekomendacja:** zachować Better Auth i Google OAuth jako kanoniczne logowanie Asc. Rozszerzenie nie loguje użytkownika bezpośrednio do Google i nigdy nie dostaje hasła ani tokenu Google; po zalogowaniu na stronie użytkownik jawnie paruje daną instalację rozszerzenia z kontem Asc.

## 1. Co już jest w kodzie

To nie jest projekt od zera. Repozytorium zawiera działający szkielet logowania i bezpieczniejszy, osobny przepływ parowania rozszerzenia. Kod nie potwierdza jednak, że prawdziwe OAuth działa na produkcyjnej domenie: nie sprawdzałem `.env` ani kont Google/Stripe, a pliki `.env.example` zawierają puste Client ID i sekrety.

Ten plan opisuje bieżący stan kodu w checkoutcie. Starszy [plan produkcyjny](production-plan.md) dokumentuje audyt `main` z 2026-10-25 i zawiera wcześniejsze ustalenia o parowaniu; przy wdrażaniu należy opierać się na obecnym kodzie i bramkach z tego dokumentu, nie przenosić automatycznie dawnych P0 jako stanu dzisiejszego.

| Obszar | Obecna implementacja | Stan / luka |
| --- | --- | --- |
| Konto Asc | Better Auth 1.7.13, PostgreSQL, tabele `user`, `account`, `session` | Jest centralne konto i sesja website. |
| Logowanie website | Przyciski Google i GitHub; Google prosi o wybór konta. Callback Better Auth jest pod `/api/auth/*`. | Kod jest, ale wymaga prawidłowych OAuth credentials, callbacków HTTPS, domeny i stagingowego testu. |
| Strony prywatne | `/dashboard/:path*` przekierowuje niezalogowanego do `/login`. Landing pozostaje publiczny. | Redirect nie zachowuje pierwotnej podstrony w `returnTo`; po zalogowaniu może prowadzić do ogólnego dashboardu. |
| Logowanie podczas parowania | `/connect` rozpoznaje brak sesji i pokazuje „Sign in before authorizing this extension”; logowanie wraca do bezpiecznie ograniczonego `/connect`. Po zalogowaniu użytkownik widzi adres konta i musi zatwierdzić połączenie. | Ten przepływ jest właściwą bazą do wdrożenia Google w rozszerzeniu. |
| Połączenie rozszerzenia | `chrome.identity.launchWebAuthFlow` otwiera stronę Asc. Używa `state`, PKCE, redirect URI z Chrome Identity, krótkiego kodu jednorazowego i jawnego potwierdzenia użytkownika. | Rozszerzenie nie otrzymuje hasła ani tokenu dostawcy OAuth. |
| Sesja rozszerzenia | Serwer wydaje access token na 10 minut oraz refresh token ważny maksymalnie 30 dni. Refresh jest rotowany, jego hash trafia do bazy, a dostęp jest sprawdzany po stronie serwera. | Odświeżanie nie przedłuża obecnie `expiresAt`; po 30 dniach użytkownik musi ponownie połączyć rozszerzenie. Trzeba zdecydować, czy to zamierzone. |
| Przechowywanie tokenów w rozszerzeniu | Refresh w `chrome.storage.local`, access w `chrome.storage.session`; oba magazyny mają `TRUSTED_CONTEXTS`. | Dobre rozdzielenie tokenu krótkiego i długiego. Nie synchronizujemy tokenów przez przeglądarkę ani stronę. |
| Brak połączenia | Prywatna strona rozszerzenia pokazuje „No account connection verified” i przycisk „Connect account”. Próba zadania pytania pokazuje komunikat, by połączyć konto na stronie rozszerzenia. | Nie otwiera automatycznie logowania/strony parowania. Przy pierwszym użyciu brakuje wygodnego CTA w miejscu błędu. |
| Wiele urządzeń | `deviceId` jest losowy i lokalny dla instalacji. `extensionSession` ma unikalność `(userId, deviceId)`, więc różne instalacje mogą być osobnymi sesjami tego samego użytkownika. | Podstawowa obsługa wielu urządzeń istnieje; nie ma strony web do przeglądania nazw, aktywności i odwoływania urządzeń. |
| Wylogowanie | Website ma `signOut`; strona rozszerzenia może odwołać własną sesję. | Nie ma pełnego panelu sesji website/urządzeń rozszerzenia ani „wyloguj wszędzie”. |

Najważniejsze pliki: [auth-server.ts](../apps/website/utils/auth-server.ts), [login/page.tsx](../apps/website/app/login/page.tsx), [ConnectMain.tsx](../apps/website/features/Connect/components/ConnectMain.tsx), [actions.ts](../apps/website/actions/actions.ts), [extension-authorization.ts](../apps/website/utils/extension-authorization.ts), [account.ts](../apps/extension/src/background/account.ts), [connect.tsx](../apps/extension/src/connect.tsx), [device-auth.ts](../apps/proxy/lib/device-auth.ts), [device.ts](../apps/proxy/routes/device.ts), [schema.prisma](../apps/proxy/prisma/schema.prisma).

## 2. Jak zachowuje się użytkownik bez logowania

### Website

- Wejście na landing nie wymaga konta — to publiczna strona produktu.
- Wejście na dashboard bez sesji przekierowuje do `/login`.
- Wejście w parowanie z rozszerzenia otwiera `/connect`. Jeśli website nie ma sesji, pokazuje link do logowania; po OAuth wraca do prośby o połączenie. Użytkownik widzi, na jakie konto się loguje i osobno zatwierdza instalację.

### Rozszerzenie

- Po kliknięciu ikony rozszerzenia otwiera się prywatna strona konta z przyciskiem „Connect account”. Kliknięcie rozpoczyna logowanie/parowanie.
- Jeśli niezalogowany użytkownik od razu zaznaczy ekran i wyśle pytanie, backend odrzuci inference; UI pokaże komunikat „Connect your Asc account in the extension's account page.” Nie otwiera jeszcze automatycznie strony logowania.
- Połączenie wymaga sesji website w kontekście OAuth i jawnego zatwierdzenia na `/connect`. Jeśli użytkownik nie ma sesji Google w danej przeglądarce, Google pokaże własny wybór/logowanie konta.

Czyli: **logowanie Google jest już podłączone w kodzie website, a rozszerzenie potrafi poprosić website o logowanie i zgodę na parowanie. Brakuje wygodnego, automatycznego poprowadzenia niezalogowanego użytkownika z pierwszego pytania do tego przepływu oraz produkcyjnego potwierdzenia OAuth.**

## 3. Docelowy model konta i wielu urządzeń

Jedno konto Asc ma jeden wewnętrzny `user.id`. Google jest metodą potwierdzenia tożsamości, a nie identyfikatorem do przekazywania między klientami. Zewnętrzne konto Google jest mapowane do rekordu Better Auth `account` przez stabilny identyfikator dostawcy; nie polegamy wyłącznie na adresie email, który może się zmienić.

Każdy kontekst dostaje własną sesję:

- Każda przeglądarka website ma osobny cookie Better Auth. Cookie jest `HttpOnly`, w produkcji `Secure`, ma właściwy `SameSite`, nie jest dostępne dla JavaScriptu i nie jest współdzielone z inną przeglądarką.
- Każda instalacja rozszerzenia w profilu przeglądarki ma oddzielne `deviceId`, refresh-token family i rekord sesji serwera. Użytkownik loguje się do tego samego konta Asc na nowym komputerze i osobno zatwierdza tę instalację.
- Backend łączy wszystkie sesje przez `userId`; historia, ustawienia i przyszły billing są wspólne dla konta, ale tokeny pozostają osobne dla każdego browser/device.
- Wylogowanie z website zamyka sesję tej przeglądarki. „Disconnect” w rozszerzeniu odwołuje tylko tę instalację. „Wyloguj wszystkie sesje/urządzenia” jest osobną, wyraźną akcją.

Rozszerzenie nie potrzebuje dostępu do Google Drive, Gmaila ani Google API. Do logowania wystarczy zakres tożsamości OpenID/email/profile używany przez Better Auth. Nie prosimy rozszerzenia o Google refresh token i nie używamy `chrome.identity.getAuthToken()` do logowania konta Asc. Google OAuth odbywa się jako standardowy OAuth klienta website, a rozszerzenie otrzymuje jedynie krótko ważny kod parowania Asc, który wymienia przy pomocy własnego PKCE verifier.

## 4. Przepływy docelowe

### 4.1 Użytkownik loguje się na stronie

1. Publiczny landing ma widoczny przycisk „Zaloguj przez Google”. Dashboard i wszystkie przyszłe prywatne widoki sprawdzają sesję po stronie serwera.
2. Niezalogowany użytkownik trafia na `/login?returnTo=<wewnętrzna ścieżka>`. Po logowaniu wraca tylko do dozwolonej ścieżki Asc; pełny URL zewnętrzny i `//host` są odrzucane.
3. Better Auth obsługuje OAuth state/callback Google oraz tworzy lub odnajduje rekord `user`/`account` i sesję website w PostgreSQL.
4. Website nie wysyła tokenów Google do rozszerzenia ani do content scriptu. Server actions/BFF ustalają `userId` wyłącznie z sesji Better Auth.

### 4.2 Użytkownik łączy rozszerzenie

1. Kliknięcie „Zaloguj i połącz” następuje w prywatnej stronie rozszerzenia. Jeśli konto nie jest połączone, zapytania do modelu są blokowane przed inference.
2. Rozszerzenie generuje losowe `state`, PKCE `verifier` i `S256 challenge`, a także używa exact redirect URI Chrome Identity. Próba jest krótko ważna i pozostaje w zaufanym kontekście rozszerzenia.
3. Chrome Identity otwiera Asc `/connect`. Jeśli brak sesji website, strona prowadzi przez `/login` z bezpiecznym `returnTo`. Po powrocie `/connect` pokazuje adres konta i prosi o świadomą zgodę na połączenie instalacji.
4. Server action weryfikuje sesję website, dokładny origin, format żądania, allowlistę produkcyjnych ID rozszerzenia, redirect URI i limity parowania. `userId` bierze tylko z sesji.
5. Serwer zapisuje hash losowego kodu, `codeChallenge`, redirect URI, user i expiry; kod jest jednorazowy i krótko ważny. Rozszerzenie odbiera redirect, sprawdza dokładne origin/path/parametry i zgodność `state`, po czym wymienia kod plus verifier.
6. Proxy atomowo zużywa kod, wiąże nową sesję z lokalnym `deviceId`, zwraca credentials Asc. Refresh token jest haszowany po stronie serwera; stary refresh jest rotowany i ponowne użycie unieważnia bieżącą rodzinę.
7. Jeśli anulowano Google OAuth, parowanie albo zgodę, nie zapisujemy aktywnej sesji i pokazujemy przycisk ponowienia. Nie kończymy pętli automatycznym ponownym otwieraniem okna.

Obecny kod realizuje większość punktów 2–6. Przed zmianą trzeba zachować jego PKCE, zgodę użytkownika, dokładne redirecty, jednorazowe zużycie kodu, hash refresh tokenu i rozdzielenie magazynów Chrome.

**Ważny warunek integracyjny:** obecnie cały przepływ website/Google uruchamiany jest wewnątrz `chrome.identity.launchWebAuthFlow`. Chrome Identity API jest udokumentowanym sposobem kończenia zewnętrznych przepływów OAuth, ale należy na stagingu potwierdzić dokładnie Google sign-in przez Better Auth w tym oknie oraz jego zgodność z wymaganiami Google dla user-agentów. Jeśli Google zablokuje logowanie w tym kontekście, fallbackiem ma być zwykła karta Chrome do website + wąski, allowlistowany kanał `externally_connectable` przekazujący wyłącznie krótki kod parowania. Nie przekazujemy cookie strony, Google ID/access tokenu ani refresh tokenu przez `postMessage`.

### 4.3 Logowanie na kolejnych komputerach

1. Użytkownik otwiera stronę Asc na kolejnym komputerze i loguje się na to samo konto Google.
2. Instaluje rozszerzenie; instalacja ma nowy losowy `deviceId` i nie odziedzicza sekretów z innego komputera.
3. Wybiera „Connect account”, potwierdza to samo konto Asc i tworzy niezależną sesję rozszerzenia.
4. Website pokazuje oba urządzenia; odwołanie jednego blokuje wyłącznie jego tokeny i nie wylogowuje drugiego komputera.

## 5. Konfiguracja Better Auth i Google

### Zostawić jednego dostawcę tożsamości Asc

Nie dodawać osobnego systemu Auth.js/NextAuth, Firebase ani ręcznej obsługi haseł obok Better Auth. Obecny Better Auth 1.7.13, schemat PostgreSQL i serwerowy `auth.api.getSession()` to właściwa baza. Przed konfiguracją sprawdzić opcje na wersji z lockfile; dokumentacja najnowsza może opisywać nowszą wersję niż zainstalowana.

Google powinien być podstawową metodą pierwszego wydania. Obecnie UI oferuje także GitHub, lecz reguły łączenia kont nie są jawnie ustawione. Rekomendacja:

- na start pokazać Google jako główną metodę;
- GitHub włączyć dopiero po ustaleniu bezpiecznego `accountLinking` i przejściu testów, albo zachować go jako provider, który tworzy/joinuje konto tylko zgodnie z jawną polityką;
- nie scalać dwóch kont Asc wyłącznie dlatego, że dwa OAuth providery zwróciły ten sam tekstowy email;
- łączenie Google/GitHub wykonać z już zalogowanego konta, po ponownym potwierdzeniu tożsamości i jawnym kliknięciu „Połącz konto”. Nie pozwalać na odpięcie ostatniej metody logowania.

### Środowiska OAuth

- Osobne Google OAuth Client ID dla development/staging/production. W Google Cloud Console zarejestrować dokładny origin website oraz callback Better Auth, zgodny z `BETTER_AUTH_URL` (zwykle `https://<host>/api/auth/callback/google`). Callback nie może być wildcardem.
- W produkcji fail-fast przy braku `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `BETTER_AUTH_URL`, produkcyjnego originu website lub allowlisty extension IDs. Nie używać domyślnego localhost w buildzie/deployu produkcyjnym.
- HTTPS na całym publicznym logowaniu, poprawny authorized domain i publikowalne home/Terms/Privacy. Obecne linki Terms/Privacy prowadzą do `#`; trzeba je zastąpić rzeczywistymi dokumentami przed publicznym OAuth.
- Ograniczyć Better Auth `trustedOrigins` do konkretnych origins. Ustawić i zweryfikować produkcyjne cookie flags, CSRF protection, rate limits, sesję i powrót z OAuth na Better Auth 1.7.13.
- Nie żądać scope poza tożsamością. Jeżeli Better Auth zapisuje OAuth access/refresh tokeny w tabeli `account`, włączyć ich szyfrowanie (`encryptOAuthTokens`) zgodnie z obsługą w zainstalowanej wersji albo ograniczyć ich retencję, bo Asc nie wywołuje Google API.
- Secretów OAuth nie umieszczać w `NEXT_PUBLIC_*`, kodzie rozszerzenia, manifest JSON, logach ani source maps.

Google wymaga dokładnego dopasowania redirect URI, parametru `state` i bezpiecznego user-agenta. Better Auth obsługuje główny web OAuth flow; Asc musi osobno chronić powrót z procesu parowania rozszerzenia.

## 6. Sesje, urządzenia i odwoływanie dostępu

W website dodać sekcję **Konto → Sesje i urządzenia**, rozróżniając:

| Typ | Dane i akcje |
| --- | --- |
| Sesje website | Aktualna/pozostałe przeglądarki, utworzenie/ostatnia aktywność, przybliżone urządzenie, „Wyloguj tę sesję”, „Wyloguj pozostałe”. Użyć API zarządzania sesjami Better Auth. |
| Instalacje rozszerzenia | Nazwa nadana przez użytkownika, przeglądarka/OS jako informacja pomocnicza, data połączenia, ostatnia aktywność, status, „Odłącz”. Backend odwołuje wybraną sesję per user, nie przyjmuje dowolnego `userId` z klienta. |

Do `extensionSession` dodać w kontrolowanej migracji potrzebne pola urządzenia (`label`, `createdAt`, `lastSeenAt`, `revokedAt` lub równoważne statusy). `deviceId` nie jest sekretem ani dowodem tożsamości; służy do rozpoznania instalacji. Dane user-agent/OS traktować jako orientacyjne, nie dowód kto się logował. Nie rejestrować pełnego IP dłużej niż uzasadnione ochroną przed nadużyciem.

Web powinien wywoływać zarządzanie przez uwierzytelniony BFF/server action lub wspólny serwis `@asc/auth`, który dostaje zweryfikowane `userId` z Better Auth. Nie przekazywać z weba swobodnego `userId`, nie ufać samemu CORS i nie współdzielić cookie website z extension API.

Polityka sesji do ustalenia i pokazania w UI:

- Website: czas życia i zachowanie „wyloguj tę przeglądarkę”/„wyloguj wszystkie”.
- Extension: obecnie absolute expiry wynosi 30 dni; refresh rotuje token, ale nie przesuwa wygaśnięcia. Zdecydować, czy utrzymać wymóg ponownego logowania co 30 dni, czy wprowadzić okres bezczynności plus rozsądny limit absolutny. Nie przedłużać sesji bez granicy.
- Revoke musi natychmiast zablokować access token na backendzie; samo usunięcie go z `chrome.storage` nie wystarczy. Po utracie/wygaśnięciu refresh UI wraca do stanu „Connect account”.
- „Disconnect” jednej instalacji nie zmienia sesji website i innych rozszerzeń. „Wyloguj wszędzie” odwołuje wszystkie sesje website i extension pod tym `userId`.

## 7. Luki do zamknięcia

| Priorytet | Luka | Zmiana |
| --- | --- | --- |
| P0 | Production Google OAuth nie jest potwierdzony; env example nie ma credentials. | Skonfigurować Google project, staging i exact callbacki; przejść cold login bez czytania ani logowania provider tokens. |
| P0 | Pierwsze pytanie bez parowania kończy się komunikatem tekstowym, a nie akcją. | Błąd `NOT_CONNECTED` ma pokazać widoczny CTA „Zaloguj i połącz”; otwiera wyłącznie prywatną stronę konta rozszerzenia, która uruchamia OAuth. Nie otwierać auth z content-scriptu ani automatycznie w pętli. |
| P0 | Dashboard redirect gubi ścieżkę, a ochrona jest oparta głównie na matcherze. | Zachować dozwolone wewnętrzne `returnTo`, sprawdzać sesję serwerowo w każdym prywatnym route handler/server action/API. Landing, login i kontrolowany `/connect` pozostają publiczne. |
| P0 | Nie ma webowej listy ani revoke sesji/device. | Dodać listę sesji Better Auth i osobną listę rozszerzeń, per-device revoke oraz „wyloguj wszędzie”. |
| P0 | Linkowanie Google/GitHub, `trustedOrigins`, cookies i OAuth token persistence nie są jawnie skonfigurowane. | Ustalić Google-first; jawne account linking/trusted origins, cookie flags, scopes, szyfrowanie/retencję tokenów providerów. |
| P1 | Rozszerzenie wygasa bez czytelnej informacji po 30 dniach. | Ustalić TTL, pokazywać przyczynę `NOT_CONNECTED` i prosty reconnect; nie wyświetlać surowych błędów serwera. |
| P1 | Linki regulaminu i polityki w logowaniu są placeholderami. | Opublikować Terms/Privacy, wyjaśnić dane Google i screenshotów, usunąć `#`. |
| P1 | Stary model `legacyUser`/tabela `User` zawiera historyczne dane uwierzytelniające. | Zablokować stary login; osobno przeanalizować hash/retencję i procedurę bezpiecznego usunięcia/archiwizacji przed publicznym startem. |

## 8. Plan realizacji

### Etap A — Google login na staging

- Zarejestrować development/staging OAuth clients i exact redirect URI dla Better Auth.
- Zweryfikować required env przy starcie; usunąć produkcyjne fallbacki do localhost.
- Ustawić explicit `trustedOrigins`, cookie/CSRF/session policy oraz jawne account linking na Better Auth 1.7.13.
- Poprawić `returnTo` dla dashboardu; przejrzeć wszystkie prywatne route’y.
- Uzupełnić Terms/Privacy linki i tekst przed consent.

**Gotowe, gdy:** czyste konto może zalogować się przez Google na staging, odświeżyć stronę, wylogować się i zalogować ponownie; błędny `state`, callback/origin i zewnętrzny `returnTo` są odrzucane; brak konfiguracji produkcyjnej zatrzymuje start.

### Etap B — pierwszy ekran rozszerzenia

- Po starcie odczytać `/user/session`; jeśli brak aktywnej sesji, oznaczyć klient jako niepołączony.
- Każde inference bez sesji kończy się przed wywołaniem providera; UI pokazuje CTA „Zaloguj i połącz”.
- Z CTA otworzyć tylko prywatną stronę konta; wykonać Google login, wrócić do `/connect`, pokazać wybrane konto i wymagać osobnego zatwierdzenia.
- Testować `chrome.identity.launchWebAuthFlow` wraz z Google OAuth. Jeśli wymagać będzie zwykłej karty, wdrożyć ograniczony external messaging z one-time code i tym samym PKCE — nigdy provider access token.

**Gotowe, gdy:** niezalogowany extension user widzi jasną ścieżkę logowania; anulowanie bezpiecznie wraca do stanu rozłączonego; po zgodzie połączenie pojawia się wyłącznie dla zaakceptowanego konta.

### Etap C — urządzenia i wylogowanie

- Dodać dane rozpoznawcze i aktywność per instalacja oraz BFF/API do listowania i revokowania sesji.
- Dodać „wyloguj tę sesję”, „odłącz rozszerzenie”, „wyloguj wszędzie”.
- Ustalić TTL website oraz extension; zachować hash/rotację refresh, obsługę replay i unieważnianie po revoke.
- Naprawić komunikaty reconnect/expired i wyczyścić lokalny access/refresh po potwierdzonym revoke lub wygaśnięciu.

**Gotowe, gdy:** dwa komputery zalogowane przez ten sam Google widzą to samo konto, ale mają różne sesje urządzeń; odwołanie jednego nie wyłącza drugiego; `logout all` unieważnia wszystkie.

### Etap D — produkcyjna gotowość

- Użyć właściwego produkcyjnego OAuth client, verified domain, HTTPS callbacków i sekretów w secret storage.
- Sprawdzić rate limit loginu/parowania/refresh, ślad audytowy zmian bezpieczeństwa i redakcję logów.
- Uruchomić scenariusze stagingowe: nowe konto, returning user, OAuth cancel/denied/error, session expiry, refresh/replay, zmiana konta, drugi browser profile, dwa komputery, revoke device, wylogowanie wszystkich, konto z już powiązanym innym providerem.
- Upewnić się, że legal/Chrome Web Store disclosure i polityka prywatności dokładnie opisują e-mail profilowy, sesje rozszerzeń, screenshot processing i retencję.

**Release gate:** Google OAuth działa w Chrome na dokładnej produkcyjnej domenie; anonim nie uzyskuje sesji ani inference; cudze konto/urządzenie nie jest dostępne przez zmianę ID; revoked device natychmiast traci dostęp; nie ma provider tokens, kodów ani screenshotów w logach.

## 9. Kryteria bezpieczeństwa

- `userId` pochodzi z Better Auth session lub zweryfikowanej device session, nigdy z JSON/URL użytkownika.
- OAuth Google używa HTTPS i weryfikowanego `state`; parowanie extension ma własne `state`, PKCE S256, exact redirect URI, krótki TTL i atomowe jednorazowe zużycie kodu.
- UI potwierdza konto/email i nazwę instalacji przed parowaniem; wymaga jawnego kliknięcia. Nie ma cichego przełączenia konta.
- Cookies website nie są udostępniane rozszerzeniu; Google access/refresh tokeny nie trafiają do rozszerzenia, strony ani proxy modeli.
- Sesje extension są per installation, z krótkim access TTL, rotowanym refresh, hashem w DB, wykrywaniem replay, revoke i maksymalnym czasem życia.
- Website sessions i extension sessions są osobnymi listami i mają jawne przyciski revoke. Konto może działać na wielu urządzeniach bez kopiowania tokenów.
- Prywatne API odpowiada `401`/`403` przed inference; błędy logowania nie ujawniają, czy dany email istnieje.
- Origin/CORS są wąską warstwą transportową, nie mechanizmem autoryzacji. Każdy handler ponownie sprawdza użytkownika i własność.

## 10. Źródła i powiązane plany

- [Kod website auth](../apps/website/utils/auth-server.ts), [login](../apps/website/app/login/page.tsx), [strona połączenia](../apps/website/features/Connect/components/ConnectMain.tsx), [autoryzacja rozszerzenia](../apps/website/utils/extension-authorization.ts).
- [Kod parowania i sesji rozszerzenia](../apps/extension/src/background/account.ts), [prywatna strona konta](../apps/extension/src/connect.tsx), [backend device sessions](../apps/proxy/lib/device-auth.ts), [schemat Prisma](../apps/proxy/prisma/schema.prisma).
- [Plan produkcyjny](production-plan.md), [plan płatności](payments.md), [audyt komunikacji web–extension](web-extension-security.md).
- Better Auth: [Google provider](https://better-auth.com/docs/authentication/google), [sesje](https://better-auth.com/docs/concepts/session-management), [użytkownicy i konta/linkowanie](https://better-auth.com/docs/concepts/users-accounts), [bezpieczeństwo](https://better-auth.com/docs/reference/security), [opcje konta i szyfrowanie tokenów](https://better-auth.com/docs/reference/options).
- Google: [OAuth web server flow](https://developers.google.com/identity/protocols/oauth2/web-server), [polityki OAuth i bezpieczny browser](https://developers.google.com/identity/protocols/oauth2/policies).
- Chrome: [Identity API](https://developer.chrome.com/docs/extensions/reference/api/identity), [OAuth w rozszerzeniach](https://developer.chrome.com/docs/extensions/how-to/integrate/oauth), [externally_connectable](https://developer.chrome.com/docs/extensions/reference/manifest/externally-connectable).
- Standard OAuth dla klientów publicznych: [RFC 8252 — OAuth 2.0 for Native Apps](https://datatracker.ietf.org/doc/html/rfc8252).
