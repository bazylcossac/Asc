# Płatności, usage i dostęp do modeli

**Status:** projekt do przeglądu produktowego i technicznego  
**Przygotowano:** 2026-10-26  
**Pierwszy rynek:** Polska  
**Płatności:** Stripe  
**Koszt modeli finansowanych przez Asc:** początkowo OpenRouter, za warstwą adapterów dostawców  

To plan implementacji, nie ostateczny cennik ani opinia prawna. Oddziela potwierdzone stawki dostawców od kwot wymagających danych o użyciu Asc i decyzji biznesowo-prawnych. Ceny modeli i operatorów płatności się zmieniają; katalog OpenRouter sprawdzono 2026-10-26 i trzeba go odświeżyć przed wydaniem.

Powiązany kontekst projektu: [plan wydania](production-plan.md), [trasa proxy](../apps/proxy/routes/openRouter.ts), [aplikacja proxy](../apps/proxy/proxy.ts), [schemat Prisma](../apps/proxy/prisma/schema.prisma), [pakiet website](../apps/website/package.json), [pakiet proxy](../apps/proxy/package.json).

## 1. Model produktu

Asc powinien udostępniać trzy sposoby finansowania inference. To odrębne źródła budżetu, których nie należy po cichu mieszać:

| Opcja | Kto płaci za modele | Co rozlicza Asc | Status na start |
| --- | --- | --- | --- |
| Własny klucz API OpenAI lub Anthropic | Użytkownik płaci dostawcy | Asc nie pobiera opłaty za inference; ewentualna opłata za funkcje Asc to osobna decyzja | Wdrożyć BYOK |
| Abonament Asc | Asc płaci dostawcy modeli | Stała opłata miesięczna do ustalenia, limit czterogodzinny i osobna pula miesięczna | Po wdrożeniu pomiaru kosztów |
| Kredyty Asc | Asc płaci dostawcy modeli | Jednorazowe doładowanie kwotą wybraną przez użytkownika, plus osobna opłata serwisowa w checkout; zapytania zużywają saldo | Po wdrożeniu ledgeru i przeglądzie prawnym/podatkowym |

Obecny kierunek to **stała cena abonamentu Asc (do ustalenia)** oraz osobne, jednorazowe doładowania kredytów w kwocie wybranej przez użytkownika: zakres startowy **30–10 000 zł na jedno doładowanie** jest tymczasowym założeniem do weryfikacji limitów konta Stripe, metod płatności i finansowania OpenRouter. Nie traktujemy 10 000 zł jako zatwierdzonej ceny ani potwierdzonego limitu któregoś dostawcy. Osobna opłata serwisowa będzie doliczana w checkout; jej kwota nadal nie jest ustalona, a 5 zł to wyłącznie przykład do analizy. Checkout przed płatnością pokazuje wartość doładowania, opłatę i łączną kwotę. Nie przełączamy użytkownika automatycznie między abonamentem, kredytami i własnym kluczem.

„Subskrypcja ChatGPT” i „Claude Pro/Max” nie są kluczami API. To osobne sposoby autoryzacji i dostępu; nie należy ich obiecywać w pierwszym wydaniu płatności. Szczegóły są w sekcji 5.

## 2. Obecny backend i zakres zmian

Backend działa jako Bun + Hono z PostgreSQL/Prisma i SDK OpenRouter. Trasa modelowa ma na stałe ustawiony model openai/gpt-5 i zwraca tekst. Nie zapisuje faktycznego usage ani kosztu dostawcy. Brakuje katalogu/allowlisty modeli, ledgeru budżetów, sejfu kluczy BYOK, checkoutu i webhooków Stripe, entitlementów abonamentowych oraz salda kredytów. Trasa modelowa jest obecnie objęta uwierzytelnianiem sesji urządzenia, ale kontrola płatności i limitów musi być egzekwowana w backendzie. Zobacz [openRouter.ts](../apps/proxy/routes/openRouter.ts) i [proxy.ts](../apps/proxy/proxy.ts).

Schemat ma użytkowników, sesje auth, sesje i granty parowania rozszerzenia, ustawienia oraz starsze pola boolean/token, np. pro, premium, tokens i premiumTokens. Nie są one systemem entitlementów ani księgą rozliczeń. W schemacie nie ma tabel Stripe, rezerwacji usage ani magazynu poświadczeń. W pakiecie proxy nie ma Stripe SDK. Website ma zależności Polar, ale nie kompletną obsługę checkoutu i billing; nie są potrzebne w wariancie Stripe.

### Odpowiedzialności API

Źródłem prawdy finansowej jest backend, a nie stan Reacta, rozszerzenie, przekierowanie po Checkout ani kwota podana przez klienta.

- POST /billing/checkout/subscription: uwierzytelnia użytkownika, mapuje skonfigurowane po stronie serwera Stripe Price ID i tworzy Checkout Session w trybie subskrypcji dla klienta Stripe przypisanego do tego użytkownika Asc.
- POST /billing/checkout/credits: przyjmuje kwotę doładowania wybraną przez użytkownika w groszach, waliduje ją po stronie serwera względem konfigurowalnego minimum/maksimum, wylicza osobną opłatę i tworzy Checkout Session jednorazowej płatności. Nie przyjmuje ceny końcowej, fee ani wartości grantowanych kredytów jako zaufanych danych z klienta.
- POST /billing/portal: tworzy dla uwierzytelnionego użytkownika sesję Stripe Customer Portal.
- POST /webhooks/stripe: weryfikuje podpis Stripe na surowym body, deduplikuje event ID, aktualizuje stan subskrypcji/płatności i księguje zdarzenia transakcyjnie.
- GET /billing/me i GET /usage: zwracają potwierdzony plan, saldo, ostatnie usage, zużycie czterogodzinne i przewidywany reset.
- POST /credentials, DELETE /credentials/:id, POST /credentials/:id/test: dodają, usuwają i testują klucze API użytkownika z kontrolą własności. Po pierwszym zapisie nie zwracamy ponownie pełnego sekretu.
- POST /openrouter/describe: ustala użytkownika i źródło finansowania ze zweryfikowanego stanu serwera; sprawdza model i limit kosztu; rezerwuje budżet/kredyty przed inference; po odpowiedzi rozlicza faktyczne usage.

Website może rozpoczynać Checkout przez uwierzytelnioną server action/BFF. Sekrety Stripe, Price ID i decyzje o entitlementach pozostają po stronie serwera. Na początek używamy hostowanego Stripe Checkout i Customer Portal. Rozszerzenie nie może otrzymać sekretów Stripe, klucza dostawcy ani prawa wyboru konta rozliczeniowego.

### Rekordy w bazie

PostgreSQL pozostaje źródłem prawdy rozliczeń. Dokładne nazwy modeli Prisma są do ustalenia, ale potrzebne są równoważne dane i ograniczenia:

- Mapowanie klienta Stripe: unikalny użytkownik Asc ↔ Stripe customer ID.
- Subskrypcja: Stripe subscription/price ID, status, okres rozliczeniowy, anulowanie i wersja entitlementu.
- Skrzynka eventów Stripe: unikalne event ID, typ, czas odbioru/przetworzenia i bezpieczny stan błędu.
- Dopisywany ledger usage/kredytów: granty, rezerwacje, końcowe obciążenia, zwolnienia, zwroty, korekty i chargebacki; wpis powiązany z żądaniem/płatnością i wersją polityki cenowej.
- Żądanie inference: uwierzytelniony użytkownik/urządzenie, model, źródło finansowania, klucz idempotency, status, rezerwacja, usage dostawcy, request ID, koszt i czasy.
- Klucz dostawcy: właściciel, provider, szyfrogram, wersja klucza, status, wynik walidacji i niejawna wskazówka do wyświetlenia. Nie przechowujemy plaintextu ani nie logujemy przesłanego klucza.
- Snapshot modelu/cennika: ID, provider, obsługiwane wejścia/wyjścia, cena, źródło i czas obserwacji.

Kwoty przechowujemy jako dokładne liczby całkowite lub fixed-precision decimal, nigdy float. Proponowane jednostki: płatności w groszach PLN, koszt dostawcy w mikrodolarach, a kredyty/obciążenia w jawnie zdefiniowanej jednostce całkowitej. Każde przeliczenie zapisuje snapshot kursu/polityki. Oddzielamy kwotę zapłaconą, przyznane kredyty, opłatę serwisową i koszt dostawcy.

### Trwała historia rozmów i obrazy

Obecny frontend rozszerzenia przechowuje `messages` tylko w stanie React; zamknięcie formularza je czyści. Kontrakt `describe` przyjmuje pytanie i obrazy jako URL-e/data URL-e, a odpowiedź zawiera tekst; schemat Prisma nie ma modeli rozmów, wiadomości ani załączników. To oznacza, że dziś nie ma wspólnej historii dostępnej po restarcie rozszerzenia ani w panelu webowym. Zobacz [FormProvider](../apps/extension/src/components/Form/providers/FormProvider.tsx), [typy wiadomości](../apps/extension/src/lib/types.ts), [kontrakt opisu](../apps/proxy/routes/openRouter.ts) i [schemat bazy](../apps/proxy/prisma/schema.prisma).

**Rekomendacja: PostgreSQL jest kanonicznym źródłem historii, a R2 przechowuje tylko binarne załączniki.** Nie zapisujemy całego czatu jako jeden rosnący plik JSON w R2. Rozmowy i wiadomości muszą dać się pobierać stronicami, filtrować po użytkowniku, kasować oraz łączyć z kosztami/usage; pojedynczy dokument wymuszałby nadpisywanie całości przy każdej odpowiedzi i utrudniałby równoległe żądania. R2 jest dobrym object storage dla screenshotów i załączników, ale nie zastępuje relacyjnych metadanych ani autoryzacji właściciela.

Minimalny schemat danych do dodania w PostgreSQL:

- `Conversation`: `id`, `userId`, tytuł edytowalny lub krótki tytuł startowy, `createdAt`, `updatedAt`, `deletedAt`, polityka retencji. Indeksy po `(userId, updatedAt)`; właściciel zawsze ustalany z uwierzytelnionej sesji.
- `Message`: `id`, `conversationId`, monotoniczny `sequence`, rola (`user`/`assistant`), `contentVersion`, treść JSONB, stan (`pending`/`complete`/`failed`), `createdAt`, opcjonalne `completedAt`, `requestId`/idempotency key. Unikalne `(conversationId, sequence)` i klucz idempotencji zapobiegają duplikatom po retry.
- `Attachment`: `id`, `conversationId`, `messageId`, tryb `ephemeral`/`retained`, opcjonalny losowy klucz obiektu R2, wykryty MIME, liczba bajtów, wymiary, opcjonalny hash, status uploadu/retencji i daty. `objectKey` pozostaje tylko na serwerze; klient zapisuje/otrzymuje `attachmentId`, nie adres R2.
- Koszt, token usage, model i provider wiążemy z istniejącym planowanym rekordem żądania inference/ledgerem, a nie z edytowalnym JSON-em wiadomości.

Treść jest wersjonowanym, walidowanym kontraktem JSONB. Przykład części wiadomości użytkownika:

```json
{
  "version": 1,
  "blocks": [
    { "type": "text", "text": "Co pokazuje ten fragment?" },
    { "type": "image_ref", "attachmentId": "att_..." }
  ]
}
```

Rola, kolejność, stan i czas należą do kolumn rekordu. JSON przechowuje treść/bloki, ale **nigdy** base64, podpisany URL, token, surowy payload OpenRouter ani sekret. Dla asystenta w pierwszej wersji wystarczy blok tekstowy. `contentVersion` pozwala później dodać np. bloki audio lub tool-call bez cichej zmiany formatu. Wspólny pakiet kontraktów musi walidować ten format w runtime, a adapter providera mapuje go na format wiadomości wybranego modelu.

Eksport do pobrania można później generować jako wersjonowany JSON/NDJSON z rekordów PostgreSQL; nie jest on formatem kanonicznym ani plikiem nadpisywanym po każdej turze.

Przepływ nowej tury powinien być asynchroniczny, żeby restart/30-sekundowy lifecycle service workera nie urywał zapisu: `POST /conversations/:id/turns` w krótkiej transakcji zapisuje wiadomość użytkownika, `pending` run/odpowiedź, rezerwację budżetu i rekord outbox/job o unikalnym `requestId`, po czym zwraca `202` z `turnId`. Osobny worker z lease/claim pobiera kontekst, wywołuje model poza transakcją DB i zapisuje odpowiedź, faktyczne usage/koszt oraz stan `complete` w kolejnej krótkiej transakcji. Extension i website odczytują `GET /turns/:turnId` lub pobierają wiadomości od ostatniego `sequence`; mogą dodać polling/SSE później. DB-backed outbox wystarczy na pierwszą skalę i nie wymaga osobnego brokera; Queues można rozważyć po pomiarze. Nieznany wynik providera po timeout trafia do reconciliation, nie jest bezwarunkowo ponawiany. Błędy kończą turę stanem `failed` z bezpiecznym kodem, nie z treścią sekretów. Ponowienie `POST` z tym samym kluczem zwraca istniejącą turę, nie tworzy drugiej płatnej operacji. Dzięki temu UI odzyskuje stan po zamknięciu panelu albo restarcie service workera.

Rozszerzenie i website korzystają z tego samego API:

- `POST /conversations` (opcjonalnie tworzone automatycznie przy pierwszej turze), `GET /conversations?cursor=...` oraz `GET /conversations/:id/messages?beforeSequence=...&limit=...`.
- `POST /conversations/:id/turns` przyjmuje tekst/bloki oraz `clientRequestId` i zwraca trwały `turnId`; `GET /turns/:turnId` pozwala odzyskać status. Backend sprawdza właściciela rozmowy, attachmentów i urządzenia. Klient nie podaje `userId` jako źródła uprawnień.
- `DELETE /conversations/:id` od razu usuwa dostęp w bazie, a skasowanie obiektów R2 wykonuje idempotentne zadanie z retry/outbox. PostgreSQL i R2 nie współdzielą transakcji; stan usuwania musi być jawny.
- Lista jest stronicowana kursorem, nie pobiera wszystkich rozmów/wiadomości naraz. Tytuł rozmowy pozostaje edytowalny; nie umieszczamy całego pytania ani URL-a strony w logach/telemetrii.

Backend buduje kontekst modelu z ostatnich wiadomości mieszczących się w limicie tokenów; nie ufa kompletnej historii przesłanej przez UI. Stare screenshoty są dołączane ponownie tylko jeśli nadal istnieje uprawniony załącznik i UI jawnie oznaczył, że ma być częścią kontekstu. Nie wysyłamy wszystkich historycznych obrazów przy każdej turze: to niepotrzebny koszt i ponowne ujawnianie prywatnej treści. Do OpenRouter obraz pobiera backend z prywatnego R2 i konstruuje payload provider-specific; nie przekazujemy providerowi trwałego/publicznego URL-a z R2.

#### Upload oraz dostęp do R2

Bucket jest prywatny, bez publicznej domeny. Backend wydaje krótkotrwały (proponowane 5 minut dla PUT) podpisany URL na jeden losowy obiekt stagingowy. Rozszerzenie przesyła obraz z kontekstu background/service worker, website z zalogowanego klienta; konfiguracja CORS i uprawnień hosta rozszerzenia musi być ograniczona do produkcyjnego website/R2 i przetestowana. Alternatywa dla problemów CORS to strumieniowy upload przez endpoint proxy z limitem bajtów.

Presigned URL jest tokenem bearer: osoba, która go otrzyma, może wykonać podpisaną operację do czasu wygaśnięcia. PUT może być ponawiany aż do wygaśnięcia, więc po uploadzie API sprawdza obiekt, odczytuje rzeczywisty rozmiar i MIME/magic bytes, odrzuca zbyt duże/wadliwe obrazy, a zaakceptowany plik kopiuje pod nowy, serwerowy klucz finalny i usuwa staging. Dopiero ten niezmienny klucz oznacza status `ready` w bazie. GET URL generujemy dopiero po sprawdzeniu właściciela, z krótkim TTL; podpisanych URL-i nie zapisujemy i nie logujemy. [Dokumentacja presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/), [uploadu](https://developers.cloudflare.com/r2/objects/upload-objects/), [model spójności](https://developers.cloudflare.com/r2/reference/consistency/).

Retencję binarnych screenshotów trzeba oddzielić od retencji tekstu rozmowy. Rekomendacja: rozmowa/tekst ma widoczny w UI stan zapisu i funkcję kasowania; przechowywanie screenshotu w historii wymaga jawnego ustawienia/wyboru przy wysyłce. Ze względu na asynchroniczne inference każdy obraz najpierw trafia do prywatnego stagingu R2; gdy użytkownik nie wybrał zachowania obrazu, usuwamy go po zakończeniu/rozstrzygnięciu inference i pozostawiamy w transcript tylko znacznik „obraz wysłany, nie zachowano”. UI i polityka prywatności muszą wyjaśniać tę krótką retencję przetwarzania. Zachowujemy wyłącznie wycięty obraz faktycznie wysłany do modelu, po normalizacji wymiarów i usunięciu zbędnych metadanych. Późniejsza tura nie może odtworzyć kontekstu obrazu, który został usunięty. Dokładne okresy retencji, domyślne ustawienie, kopie zapasowe i moment trwałego usuwania są decyzjami produktowymi/prywatnościowymi, nie należy ich hardkodować bez ustalenia.

### Obsługa eventów Stripe

Przekierowanie po Checkout nie dowodzi, że backend ma przyznać usługę. Kredyty przyznajemy dopiero po zweryfikowanym evencie opłaconego Checkout, w tym po asynchronicznym sukcesie dla odroczonych metod płatności. Entitlement subskrypcji wynika wyłącznie ze zweryfikowanego stanu płatności/subskrypcji. Obsługujemy nieudaną płatność, anulowanie, zmianę planu, zwrot i spór. Stripe wskazuje m.in. eventy checkout.session.completed, checkout.session.async_payment_succeeded i checkout.session.async_payment_failed do realizacji płatności. [Realizacja Checkout](https://docs.stripe.com/payments/existing-customers?platform=web&ui=stripe-hosted), [typy eventów Stripe](https://docs.stripe.com/api/events/types?event_types-invoice.payment_succeeded=).

Webhooki muszą być idempotentne. Unikalny event ID chroni przed ponownym przetworzeniem, a unikalny Checkout Session/payment ID zapobiega podwójnemu grantowi, gdy różne eventy dotyczą tego samego zakupu. Zapis eventu oraz zmiana ledgeru/entitlementu odbywają się w jednej transakcji. Dodajemy reconciliation ze Stripe dla pominiętych lub nieprzetworzonych eventów.

Stripe Checkout obsługuje płatności jednorazowe i subskrypcje. Dla elastycznej kwoty zakup tworzymy po stronie serwera z `line_items.price_data` i kwotą w groszach, zamiast udostępniać klientowi możliwość zmiany ceny już utworzonej sesji. [Tworzenie Checkout Session](https://docs.stripe.com/api/checkout/sessions/create), [limity i jednostki walut Stripe](https://docs.stripe.com/currencies).

## 3. Limity abonamentu: cztery godziny i pula miesięczna

Aktualne FAQ T3 Chat opisuje pulę Base odnawianą co cztery godziny i pulę Overage odnawianą przy miesięcznym odnowieniu planu. Przy starcie zapytania rezerwuje się szacowany koszt, a po odpowiedzi rozlicza rzeczywisty i oddaje niewykorzystaną rezerwę. Długi kontekst, załączniki, wyszukiwanie i drogie modele zużywają więcej. [Usage meter T3 Chat](https://t3.chat/faq).

Rekomendowana polityka Asc:

1. Każdy plan ma **limit wydatku w oknie czterogodzinnym** ograniczający nagłe piki i **limit miesięczny** będący twardą granicą kosztu modeli.
2. Rozliczamy użycie, nie liczbę wiadomości. Pytanie ze screenshotem może kosztować więcej niż krótki tekst.
3. Przed inference backend wylicza ostrożną rezerwację na podstawie modelu z allowlisty, liczby/rozmiaru obrazów, kontekstu i limitu odpowiedzi. Atomowo rezerwuje środki względem obu limitów. Jeśli nie mieści się w budżecie, odrzuca żądanie przed kontaktem z OpenRouter.
4. Po odpowiedzi rozlicza faktyczne usage/koszt i zwalnia resztę rezerwy. Jeśli timeout pozostawia niepewny koszt lub stan u dostawcy, zapisuje sprawę do reconciliation; nie ponawia bezwarunkowo i nie wpisuje fikcyjnego kosztu zero.
5. Pula miesięczna odnawia się wyłącznie z opłaconym okresem subskrypcji. Limit czterogodzinny odnawia się niezależnie i nie kumuluje bez ograniczeń. Miesięczny cap zatrzymuje dalsze użycie po wyczerpaniu wszystkich kolejnych odnowień czterogodzinnych.
6. Po wyczerpaniu użytkownik czeka na reset albo jawnie zmienia źródło finansowania. Na początku nie ma automatycznego pobrania kredytów ani cichego przejścia na BYOK/Asc.

**Rekomendacja algorytmu:** limit kroczący z ostatnich czterech godzin, liczony z kosztów zakończonych i zarezerwowanych żądań. Każde żądanie wypada z limitu po czterech godzinach od startu; UI pokazuje najbliższy reset/uwolnienie limitu. Zapobiega to wykorzystaniu pełnej puli tuż przed sztywnym resetem i ponownemu wykorzystaniu pełnej puli chwilę po nim. Jeśli wybierzemy reset skokowy jak w T3, należy zapisać to jako decyzję produktową; miesięczna pula pozostaje konieczna.

Nie da się rzetelnie ustalić ceny abonamentu w PLN bez danych o użyciu Asc. Należy zmierzyć realistyczne screenshoty, krótkie pytania, długi kontekst, załączniki i drogie modele. Wyliczyć koszt dostawcy na użytkownika/miesiąc p50, p90, p95 oraz limit dla użycia skrajnego/nadużycia. Następnie odjąć podatki/VAT, Stripe Payments/Billing, opłatę zakupową OpenRouter, infrastrukturę/wsparcie i założoną marżę. Nie oferować „bez limitu”. Egzekwować limity na żądanie, obrazy, wynik i globalny koszt usługi.

## 4. Jednorazowe kredyty Asc

Kierunek doładowania: użytkownik wybiera kwotę kredytów Asc w przedziale **30–10 000 zł na jedną wpłatę**; górny próg jest tymczasowy do weryfikacji limitów Stripe/OpenRouter. Osobna opłata serwisowa jest doliczana w checkout. Na początku bez automatycznego doładowania. Przed potwierdzeniem klient widzi wartość kredytów, opłatę i sumę.

Dokumentacja Stripe podaje dla PLN minimum płatności 2 zł oraz ogólny maksymalny charge 999 999,99 zł (limit liczby cyfr API dla większości walut); sieć kartowa, metoda płatności lub konto Stripe mogą ustawić niższy pułap. OpenRouter podaje w swoim regulaminie minimum 5 USD i maksimum 25 000 USD dla zakupu kredytów na koncie OpenRouter. To limit zakupu upstream na koncie Asc, nie bezpośredni limit wpłaty konkretnego użytkownika; wpływa jednak na finansowanie, walutę/FX oraz globalne limity wydatku. Dlatego zakres użytkownika 30–10 000 zł pozostaje tymczasowym limitem operacyjnym do potwierdzenia dla kont Stripe i OpenRouter oraz wybranych metod płatności. Opłata serwisowa zwiększa kwotę checkout ponad wartość kredytów. [Limity Stripe dla walut](https://docs.stripe.com/currencies), [warunki OpenRouter dotyczące zakupu kredytów](https://openrouter.ai/terms).

Kwota wybrana w UI jest wyłącznie żądaniem użytkownika: backend parsuje ją jako całkowitą liczbę groszy, sprawdza minimum/maksimum, ustala fee i zapisuje niezmienny rekord oczekującego zakupu z kwotą doładowania, fee, walutą i wersją polityki. Dopiero z tych serwerowych wartości tworzy pozycje Stripe Checkout (np. jednorazowe `price_data` z kwotą w groszach). Klient nie może zmienić kwoty po utworzeniu sesji. Webhook sprawdza podpis, identyfikator oczekującego zakupu, walutę, status i zgodność sumy; kredyty przyznaje dokładnie raz z rekordu zakupu, nie z dowolnych metadanych ani z samego redirectu. Robocze 10 000 zł oznacza wartość samych kredytów, a opłata jest doliczana do sumy płatności; trzeba potwierdzić, czy limit 10 000 zł powinien obejmować kwotę kredytów czy całe obciążenie checkout.

To jest elastyczna kwota, ale nie dowolna: oba progi i fee są konfigurowane po stronie serwera, a backend egzekwuje też limit łącznego salda/niezrealizowanych zakupów po określeniu polityki ryzyka. Saldo kredytów jest oddzielne od puli abonamentu. Decyzja do ustalenia: czy kredyty mają być dostępne po wyczerpaniu abonamentu; rekomendowany domyślny stan to nie, dopóki użytkownik jawnie się na to nie zgodzi.

Osobna opłata jest wybranym kierunkiem, ale **jej kwota i traktowanie podatkowe nie są ustalone**. 5 zł to przykład, nie cena zatwierdzona. Nie zakładamy, że pokrywa koszty: Stripe nalicza prowizję od całej transakcji, OpenRouter pobiera opłatę przy zakupie własnych kredytów Asc, a dodatkowo mogą wystąpić podatki, rozliczenie płatności i FX. Stała opłata stanowi większy procent małego doładowania; trzeba sprawdzić odbiór łącznej ceny.

Nie nazywamy tego ogólnym portfelem gotówkowym. Kredyty są przeznaczone na usługę AI Asc; nie mogą być transferowane między użytkownikami ani akceptowane przez podmioty trzecie. Sam opis nie przesądza klasyfikacji prawnej ani obowiązku zwrotu. Polski prawnik/księgowość powinni przeanalizować konstrukcję, w szczególności wygaśnięcie i niewykorzystane saldo, anulowanie, zwroty, chargebacki, natychmiastowe rozpoczęcie usługi cyfrowej i VAT B2C. UOKiK opisuje wymogi zgody, informacji i potwierdzenia przy utracie prawa odstąpienia od niektórych odpłatnych treści cyfrowych; zastosowanie do pakietu kredytów AI trzeba sprawdzić dla konkretnej umowy. [UOKiK: wyjątki od prawa odstąpienia](https://prawakonsumenta.uokik.gov.pl/prawo-odstapienia-od-umowy/wylaczenia-prawa-do-odstapienia/). Przed sprzedażą konsumentom w innych krajach UE księgowość powinna ocenić procedurę VAT OSS. [Ministerstwo Finansów: OSS/IOSS](https://podatki.gov.pl/pozostale/tax-free-vat-refund-vap-oss-i-ioss/punkt-kompleksowej-obslugi-oss-i-ioss).

## 5. Modele obsługujące wejściowe obrazy

Pierwsza wersja Asc analizuje screenshoty i zwraca tekst. Ta sekcja dotyczy wejścia obrazu/vision, nie generowania obrazów. OpenRouter oznacza obsługę obrazu przez image w architecture.input_modalities; katalog jest dynamiczny. Koszt obrazu zależy od modelu/dostawcy i rozdzielczości. Do księgowania używamy rzeczywistego kosztu z odpowiedzi, zamiast szacować screenshot na podstawie ogólnej liczby tokenów. [API katalogu modeli OpenRouter](https://openrouter.ai/docs/api/api-reference/models/get-models), [przewodnik vision](https://openrouter.ai/blog/tutorials/send-image-to-llm/), [rozliczanie OpenRouter](https://openrouter.ai/support/).

**Snapshot katalogu OpenRouter z 2026-10-26.** Poniższe dokładne ID modeli były w aktualnym katalogu i przyjmowały wejściowy obraz. Ceny to USD za milion tokenów promptu/odpowiedzi zwrócone przez katalog. Nie są ceną za screenshot i nie zawierają marży Asc, kosztu płatności ani podatku. Wersje preview/alias i ceny mogą się zmieniać; przed wydaniem odświeżamy katalog i testujemy.

| Kandydat do Q&A ze screenshotu | Prompt / odpowiedź USD za 1 mln | Status |
| --- | ---: | --- |
| deepseek/deepseek-v4.1-flash | $0.02 / $1.00 | Tani kandydat; sprawdzić OCR/UI i ograniczenia |
| openai/gpt-5-nano | $0.05 / $0.40 | Tani kandydat |
| anthropic/claude-haiku-5.5 | $0.10 / $0.50 | Tani kandydat |
| google/gemini-3.1-flash-lite | $0.25 / $1.50 | Tani kandydat |
| openai/gpt-5.4-mini | $0.75 / $4.50 | Kandydat średniego kosztu |
| anthropic/claude-sonnet-5.5 | $2.00 / $10.00 | Kandydat średniego/wysokiego kosztu |
| google/gemini-3.1-pro-preview | $2.00 / $12.00 | Preview; nie włączać jako płatnego domyślnego przed sprawdzeniem stabilności/cyklu życia |
| anthropic/claude-opus-4.8 | $5.00 / $25.00 | Drogi kandydat; włączyć tylko, jeśli jakość uzasadni koszt |
| openai/gpt-5.5 | $5.00 / $30.00 | Drogi kandydat |
| openai/gpt-5.5-pro | $30.00 / $180.00 | Bardzo drogi; wykluczyć z pierwszej wersji bez konkretnego przypadku i twardego limitu |

To snapshot dynamicznego API, nie obietnica stałej ceny. OpenRouter może udostępniać różne warianty dostawców, zmieniać routing i modele preview. Przed włączeniem modelu utrzymujemy małą allowlistę po stronie serwera i weryfikujemy dla każdej trasy: wejście obrazu, URL/base64, typ wyniku, limity kontekstu/odpowiedzi, dostawcę, cenę i obsługę błędów. Nie pokazujemy całego katalogu zewnętrznego bezpośrednio w selektorze. Nie przełączamy po cichu na inny model/dostawcę o znacząco innym koszcie lub możliwościach.

Oceniamy przynajmniej jednego taniego, średniego i drogiego kandydata na testowym, zaakceptowanym zbiorze screenshotów podobnych do Asc: mały tekst UI, gęsta strona, wykres/tabela, crop high-DPI, kilka obrazów oraz nieczytelny obraz. Mierzymy poprawność, opóźnienie, koszt obrazu i faktyczny usage.cost. To plan testów, nie twierdzenie, że modele przeszły już ocenę.

### Abonamenty ChatGPT i Claude

**Plan ChatGPT:** oficjalne Sign in with ChatGPT OpenAI dopuszcza kwalifikujące się żądania Responses API, ale dokumentacja wymaga ubiegania się o dostęp dla aplikacji płatnych lub zdalnie hostowanych. Przepływ open source/lokalny nie jest obejściem dla hostowanego Asc. Dostępne modele zależą od autoryzowanej sesji i zakresu integracji. Nie obiecujemy teraz stałej listy. Po zatwierdzeniu Asc pobiera listę modeli dla sesji i testuje obsługę obrazu na każdym dozwolonym modelu. Ogólne wsparcie obrazów w OpenAI API nie dowodzi, że każdy model jest dopuszczony do użycia w planie. [SIWC: przegląd](https://developers.openai.com/siwc/token-sharing-open-source), [wniosek o client ID](https://developers.openai.com/siwc/request-client-id), [wejścia obrazowe OpenAI](https://developers.openai.com/api/docs/guides/images-vision?api-mode=chat).

**Plan Claude Pro/Max:** Anthropic opisuje dostęp Pro/Max w produktach Claude, np. Claude Code, ale Claude.ai i API Console to osobne produkty; subskrypcja Claude sama nie daje użycia API. Nie znalazłem ogólnie udokumentowanej, wspieranej ścieżki API, która pozwalałaby Asc wysyłać dowolne zapytania vision na abonament klienta Pro/Max. Nie scrapujemy tokenów subskrypcji ani nie używamy credentials Claude Code. Na start obsługujemy oficjalny klucz API Anthropic i modele API z obrazami; aktualny katalog trzeba zweryfikować i przetestować. [Anthropic: plan a rozliczenie API](https://support.anthropic.com/en/articles/9876003-i-subscribe-to-a-paid-claude-ai-plan-why-do-i-have-to-pay-separately-for-api-usage-on-console), [vision](https://docs.anthropic.com/en/docs/build-with-claude/vision), [status modeli](https://docs.anthropic.com/en/docs/about-claude/model-deprecations).

## 6. Koszty dla Polski

Poniższe stawki sprawdzono 2026-10-26. Przed wydaniem potwierdzamy je na koncie Stripe Asc; cennik może się zmienić, a umowa niestandardowa może mieć inne stawki.

| Koszt | Potwierdzona stawka | Zastosowanie |
| --- | --- | --- |
| Stripe Payments, opłata bazowa | Brak opłaty startowej i miesięcznej w standardowym cenniku | Nie obejmuje opłat za transakcje ani dodatkowych produktów Stripe |
| Stripe, standardowa karta EEA | 1,5% + 1,00 zł za udaną transakcję online | Abonament lub Checkout jednorazowy; zależy od karty/metody |
| Stripe, premium karta EEA | 1,9% + 1,00 zł | Karty zaklasyfikowane jako premium EEA |
| Stripe, karta UK | 2,5% + 1,00 zł; dodatkowe 2%, jeśli wymagane jest przewalutowanie | Opcjonalnie, jeśli włączymy karty z UK |
| Stripe, karta międzynarodowa spoza EEA/UK | 3,25% + 1,00 zł; dodatkowe 2%, jeśli wymagane jest przewalutowanie | Opcjonalnie, jeśli włączymy te karty |
| Stripe BLIK | 1,6% + 1,00 zł | Opcjonalna polska metoda płatności |
| Stripe Przelewy24 | 1,9% + 1,00 zł | Opcjonalna polska metoda płatności |
| Stripe Billing, Pay as you go | 0,7% wolumenu Billing; wyłączone jednorazowe faktury | Plan subskrypcyjny; potwierdzić dla wybranej integracji/umowy |
| Stripe Tax Basic | 0,5%/transakcję dla kwalifikujących się integracji Billing/Checkout/faktur, gdzie Asc jest zarejestrowany; tryb API podaje 2 zł/transakcję | Opcjonalne; nie uwzględnione w podstawowym wariancie i nie zastępuje porady podatkowej |
| Stripe Tax Complete | Od 360 zł/mies. przy umowie rocznej | Opcjonalna usługa obejmująca m.in. rejestracje, kalkulacje i rozliczenia; nie jest wymagana do samej integracji Checkout |
| Stripe Checkout z własną domeną | 10 USD/mies. | Opcjonalne brandowanie hostowanego Checkout/portalu; można zacząć bez tego |
| Stripe faktura po jednorazowym Checkout | 0,4% wartości transakcji, limit 2 USD/fakturę | Tylko jeśli wybierzemy generowanie faktur po zakupie przez Stripe; sprawdzić aktualną stawkę dla konta |
| Stripe Radar pay-as-you-go | Od 0,23 zł za przeskanowaną transakcję | Opcjonalny plan ochrony; potwierdzić, co jest już zawarte w wybranym cenniku Payments |
| Zwrot Stripe | Standardowo nie wracają pierwotne opłaty processing/currency conversion | Uwzględnić w ekonomice zwrotów |
| Spór Stripe | 90 zł za otrzymany spór; opłata 90 zł za ręczne odparcie jest według cennika zwracana po wygranej | Chargeback może kosztować więcej niż mały pakiet |
| OpenRouter Standard | 5,5% przy zakupie kredytów Asc w OpenRouter | Koszt zasilenia dostawcy, nie opłata od pojedynczego inference |
| OpenRouter Business | 8% przy zakupie kredytów OpenRouter | Porównać pełne funkcje/umowę; nie zakładać, że jest taniej |
| BYOK API OpenAI/Anthropic | Koszt inference płaci użytkownik dostawcy według jego bieżącej ceny | Brak kosztu modelu po stronie Asc; nadal ponosimy koszt backendu/transferu i obsługi sekretu |
| Abonament ChatGPT/Claude użytkownika | Umowę i opłatę ma użytkownik u danego dostawcy | Nie księgować jako kosztu ani przychodu Asc; użycie przez Asc wymaga osobnej, oficjalnej zgody/integracji |
| Inference | Zmienny koszt modelu/provider, tokenów wejścia/wyjścia i obrazu | Główny koszt zmienny; zapisywać koszt faktyczny |
| FX/rozliczenie | Zależy od rozliczenia Stripe, zakupu USD OpenRouter i banku | Zmierzyć na prawdziwym koncie; nie zakładamy kursu PLN/USD |
| Infrastruktura | Workers/runtime, PostgreSQL, hosting web, storage, logi, email/auth i backupy | Dostawca i wolumen nieustalone; pełnej kwoty nie da się podać rzetelnie |
| Podatki/księgowość/prawo | Zależą od firmy, VAT, konstrukcji płatności/kredytów i rynku | Wymagają polskiego przeglądu przed sprzedażą |

Źródła: [cennik Stripe Polska](https://stripe.com/en-pl/pricing), [Stripe Billing](https://stripe.com/billing/pricing), [Stripe Tax Polska](https://stripe.com/en-pl/tax/pricing), [OpenRouter pricing](https://openrouter.ai/pricing). Jeśli wybierzemy Stripe Tax API, potwierdzamy opłatę za liczbę kalkulacji dla wybranej integracji. Plan wydania rozważa Cloudflare Workers: Workers Paid zaczyna się obecnie od $5/mies., obejmuje 10 mln requestów i 30 mln ms CPU; nadwyżka to $0.30/mln requestów i $0.02/mln ms CPU. To nadal nie obejmuje PostgreSQL. [Cennik Workers](https://developers.cloudflare.com/workers/platform/pricing/).

### Cloudflare R2 dla załączników rozmów

Przyjęty wariant kosztów to prywatna klasa **Standard**. Według aktualnego cennika R2 kosztuje $0.015/GB-month storage, $4.50 za milion operacji Class A i $0.36 za milion Class B; miesięczny free tier obejmuje 10 GB-month, 1 mln Class A i 10 mln Class B. Egress do Internetu jest bezpłatny. Storage liczy się jako średnia dobowa objętość w miesiącu, a jednostki billingowe są zaokrąglane w górę. [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/).

| Średnia przechowywana objętość (GB-month) | Szacowany koszt samego Standard storage |
| ---: | ---: |
| 10 GB-month | $0 w ramach free tier |
| 100 GB-month | ok. $1.35/miesiąc: (100 − 10) × $0.015 |
| 1 000 GB-month (1 TB) | ok. $14.85/miesiąc: (1 000 − 10) × $0.015 |

Operacje w opisywanym przepływie: PUT do staging i CopyObject do klucza finalnego to zwykle dwie operacje Class A na zachowany obraz; HEAD po uploadzie i każde GET obrazu to Class B; DeleteObject jest bezpłatne według klasyfikacji R2. Orientacyjnie 1 mln zaakceptowanych uploadów z kopiowaniem do finalnego obiektu to ok. 2 mln Class A, czyli ok. **$4.50** ponad miesięczny 1 mln darmowych operacji. 1 mln HEAD + 10 mln odczytów to 11 mln Class B, czyli ok. **$0.36** ponad darmowe 10 mln. To prosty model operacji, bez multipart, retry i innych wywołań; dokładną liczbę mierzymy z telemetrii.

Te wartości są estymacją samego R2, bez VAT/FX, hostingu proxy/Workers, PostgreSQL i backupów, generowania/analizy obrazu przez model ani kosztów retencji/usuwania. Dla skali: 1 000 GB stale przechowywanych obrazów to ok. $14.85/miesiąc ponad free tier, ale 100 000 GB to ok. $1 499.85/miesiąc; retencja i średni rozmiar screenshotu są więc ważniejsze niż sam ruch download. Koszt tekstowej historii PostgreSQL zależy od dostawcy, dysku i backupu, których jeszcze nie wybraliśmy — należy mierzyć rzeczywisty rozmiar JSONB/indeksów po prototypie.

Standard rekomenduję na start: screenshoty aktywnych rozmów są odczytywane ponownie, a Standard nie ma opłaty za retrieval ani minimalnego czasu przechowywania. Infrequent Access kosztuje mniej za GB-month, lecz ma opłatę za retrieval oraz minimalny 30-dniowy okres. Nie przenosimy do R2 zwykłych wiadomości ani całego eksportu JSON na każde żądanie.

### Przykładowe prowizje Stripe

To tylko wyliczenia z publicznego cennika; nie są ostateczną marżą ani rozliczeniem podatków:

- Jednorazowa płatność 30 zł standardową kartą EEA: 30 × 1,5% + 1 = **1,45 zł** prowizji.
- 30 zł kredytów + 5 zł opłaty, łącznie 35 zł tą kartą: 35 × 1,5% + 1 = **1,525 zł** prowizji.
- Te same 35 zł przez BLIK: 35 × 1,6% + 1 = **1,56 zł**; przez Przelewy24: 35 × 1,9% + 1 = **1,665 zł**.
- Abonament 30 zł standardową kartą EEA: 1,45 zł processing + 0,21 zł Stripe Billing przy 0,7% = **1,66 zł**, przed podatkiem, modelami, infrastrukturą i innymi opłatami.

Przykład 5 zł nie jest zatwierdzony ani zweryfikowany jako odpowiednia opłata. Trzeba go ocenić po ustaleniu podatków, miksu metod płatności, opłat Stripe i kosztu upstream. Cennik Stripe wymienia dodatkowe stawki dla kart międzynarodowych i przewalutowania. Pierwszy rynek to Polska i Checkout ma być w PLN; decyzja o akceptacji kart międzynarodowych pozostaje otwarta.

## 7. Ekonomika jednostkowa przed ustaleniem cen

Nie ustalamy kwot abonamentu ani stawek zużycia kredytów przed pomiarem. Surowy koszt inference nie jest pełnym kosztem produktu.

- **Przychód netto z abonamentu** = płatność klienta minus właściwe podatki/VAT, Stripe Payments oraz Stripe Billing, jeśli dotyczy.
- **Marża po kosztach usługi** = przychód netto minus inference OpenRouter (z alokacją opłaty 5,5%/8%), stratę FX/settlement, przypisaną infrastrukturę/bazę/storage/monitoring/email/support i rezerwę zwrotów/chargebacków.
- Dla pakietu jednorazowego liczymy koszty od pełnej kwoty obciążenia **wraz z osobną opłatą**. Wartość przyznanych kredytów pokazujemy i księgujemy osobno.

OpenRouter jest finansowany w USD, a Checkout ma być w PLN. Zapisujemy koszt dostawcy w USD i osobny snapshot przeliczenia na PLN. Zmiana kursu lub opóźniona zmiana cennika nie może uniemożliwić audytu wcześniejszego użycia.

Przed ustaleniem cen w PLN:

1. Zmierzyć rzeczywisty koszt OpenRouter oraz tokeny/obrazy na realistycznych screenshotach, kontekście i wynikach.
2. Przetestować mały tekst, wysoką rozdzielczość, wiele załączników i długi kontekst. Jeśli fallback jest włączony, rezerwować maksymalny koszt dozwolonego fallbacku.
3. Policzyć rozkład miesięcznego kosztu dostawcy na użytkownika (p50/p90/p95 i scenariusz wysokiego użycia/nadużycia); ustawić oba limity poniżej jawnego limitu kosztu.
4. Dodać metody płatności i prowizje Stripe dla różnych kwot doładowania, Billing jeśli wybrane, koszt zakupu kredytów OR, FX oraz założenia o zwrotach/sporach. Stały składnik prowizji Stripe sprawia, że ekonomika małych wpłat różni się procentowo od dużych.
5. Ustalić marżę i listę modeli, a dopiero potem abonament w PLN oraz przelicznik kosztu inference na zużycie kredytów.

## 8. Zasady bezpieczeństwa płatności i usage

- Backend ustala user ID i źródło finansowania ze zweryfikowanej sesji/urządzenia. Nie ufa ID użytkownika, kwotom Stripe ani kosztowi dostawcy z klienta.
- Weryfikować podpis webhooka Stripe; deduplikować eventy i zakup.
- Powrót z Checkout służy UX, a grant kredytów/abonamentu pochodzi ze zweryfikowanego stanu Stripe.
- Nie logować kluczy dostawców/Stripe, nie umieszczać ich w payloadzie rozszerzenia, browser storage ani metadata Stripe. Metadata zawiera wyłącznie niejawne ID wewnętrzne.
- Klucze BYOK są szyfrowane, przypisane do providera i wysyłane wyłącznie na oficjalny host HTTPS tego dostawcy; nigdy do OpenRouter. Bez dowolnego baseURL i bez cichego fallbacku na klucz Asc.
- Serwerowa allowlista modeli. Limity kosztu, obrazów/bajtów/pikseli, promptu/wyniku, równoległości, deadline, anulowania i idempotency egzekwuje backend.
- Rezerwować usage atomowo przed inference. Równoległe żądania nie mogą wydać dwa razy tych samych kredytów/limitu.
- Retencja screenshotów/promptów jawna. Rekordy rozliczeń zachowują koszty i ID bez przechowywania bajtów obrazu, jeśli nie są potrzebne.
- Reconcile stanu Stripe oraz usage/kosztu OpenRouter; alarmy na błędy webhooków, niepewne rozliczenie i niski stan konta dostawcy.
- Globalny i dzienny limit wydatków Asc, nie tylko per użytkownik. Przejęte konto/urządzenie nie może wyczyścić wspólnego salda upstream.

## 9. Etapy implementacji i kryteria zakończenia

### Etap A — potwierdzenie faktów płatniczych i dostawców

- [ ] Potwierdzić Polskę jako rynek, podmiot/konto Stripe, rozliczenie PLN, metody płatności (karty/BLIK/P24) i politykę kart międzynarodowych.
- [ ] Potwierdzić konkretne produkty Checkout/Billing/Tax i stawki dla konta Asc.
- [ ] Potwierdzić rzeczywiste limity zakupów, metody płatności, walutę i funding dla kont Stripe oraz OpenRouter; regulamin OpenRouter podaje 5–25 000 USD na ich własny zakup kredytów, ale nie rozstrzyga limitu polskiej wpłaty użytkownika w Asc. Utworzyć oddzielne workspace/klucze dla dev/staging/prod.
- [ ] Wykonać reprezentatywne wywołania modeli; zapisać realny koszt obrazów i kształt response usage.
- [ ] Uzyskać decyzję księgową/prawną o saldzie PLN, osobnej opłacie, VAT, zwrotach, wygaśnięciu, regulaminie i natychmiastowym rozpoczęciu usługi.

**Koniec etapu:** istnieje wersjonowana lista modeli, arkusz kosztów i zatwierdzona specyfikacja doładowania/planu. Nie włączamy produkcyjnych płatności, póki kluczowe kwestie są nierozstrzygnięte.

### Etap B — fundament kosztów i entitlementów w apps/proxy

- [ ] Dodać migracje: mapowanie klienta Stripe, subskrypcje, inbox webhooków, ledger/rezerwacje, sejf kluczy i snapshoty cen.
- [ ] Wdrożyć entitlement subskrypcji i ledger kredytów z dokładnymi kwotami, atomową rezerwacją/settlement/release i idempotency.
- [ ] Zmienić /openrouter/describe tak, by przyjmował allowlistowany model/źródło finansowania i zapisywał faktyczne usage/koszt; egzekwować serwerowe defaulty i limity.
- [ ] Dodać request/provider ID, koszt, metadane obrazu i status telemetryczny, bez promptu/obrazu/sekretów.
- [ ] Dodać modele `Conversation`, `Message`, `Attachment` z ownership, sequence, wersjonowanym JSONB, stanami turnu, indeksami i kluczami idempotencji; nie przechowywać base64 ani surowych requestów providera w wiadomościach.
- [ ] Zmienić wywołanie modelu na asynchroniczny, idempotentny turn z DB-backed outbox: wiadomość użytkownika, rezerwacja budżetu, `pending` status, worker inference, finalna odpowiedź i faktyczne usage; extension i website odzyskują stan z paginowanego API po restarcie klienta.
- [ ] Dodać prywatny R2 Standard za binary screenshot/attachment, warstwę storage adapter (S3 API dla obecnego Bun; binding przy ewentualnym Workers runtime), staged upload/finalize, krótkie signed URLs, weryfikację ownera, retencję oraz retry/outbox przy usuwaniu.
- [ ] Ustalić tekstową retencję, osobne opt-in dla screenshotów i eksport/usuwanie także z backupów; UI ma pokazywać, czy obraz zachowano.
- [ ] Dodać testy rezerwacji równoległych, salda ujemnego, timeout/retry, błędnego usage, zmian ceny i własności między kontami.

**Koniec etapu:** każde wywołanie modelu jest uwierzytelnione, zarezerwowane budżetowo, wycenione i audytowalne; ta sama historia jest dostępna tylko właścicielowi z rozszerzenia i website, retry nie duplikuje tury, a usunięcie rozmowy skutkuje usunięciem jej obiektów R2.

### Etap C — subskrypcja Stripe

- [ ] Dodać Stripe SDK i konfigurację po stronie serwera; klucze testowe lokalnie/staging, produkcyjne w secret storage.
- [ ] Dodać Checkout Session po stronie serwera dla stałych miesięcznych Price ID i Customer Portal.
- [ ] Dodać podpisane, idempotentne webhooki lifecycle/płatności i reconciliation.
- [ ] Przyznawać miesięczny budżet tylko dla opłaconego okresu; określić past-due/grace/cancel-at-period-end.
- [ ] Pokazywać plan, odnowienie, usage 4h/miesięczne, resety i historię płatności z backendu.

**Koniec etapu:** testy subskrypcji, odnowienia, błędnej płatności, anulowania, zmiany planu i duplikatów/eventów poza kolejnością nie przyznają nadmiarowego usage.

### Etap D — elastyczne doładowanie kredytów i osobna opłata

- [ ] Dodać wybór kwoty doładowania; tymczasowy zakres to 30–10 000 zł, do weryfikacji limitów Stripe/OpenRouter. Osobną opłatę doliczać w checkout; potwierdzić, czy limit obejmuje wartość kredytów czy całe obciążenie.
- [ ] Walidować całkowitą kwotę w groszach po stronie backendu, naliczać fee wyłącznie według serwerowej konfiguracji i zapisywać niezmienny zakup przed utworzeniem Checkout Session.
- [ ] Utworzyć pozycje Checkout z serwerowych kwot; nie ufać cenie, fee, walucie ani kwocie kredytu przesłanym ponownie przez klienta. Egzekwować limit salda i sumy otwartych checkoutów.
- [ ] Przyznać dokładnie kwotę kredytów z rekordu oczekującego zakupu dopiero po zweryfikowanym sukcesie webhooka; osobno księgować fee, refundy, spory i chargebacki.
- [ ] Wdrożyć historię ledgeru/potwierdzeń oraz zatwierdzone treści praw konsumenta/zwrotów.
- [ ] Dodać jawne ustawienie, czy kredyty mogą działać po limicie subskrypcji; domyślnie wyłączone do opt-in.

**Koniec etapu:** testowy zakup grantuje dokładnie raz; płatność nieudana/nieopłacona/duplikat nie przyznają kredytów; zwroty/spory są księgowane.

### Etap E — BYOK i katalog modeli

- [ ] Wdrożyć szyfrowane dodawanie/test/usuwanie/rotację kluczy API OpenAI i Anthropic.
- [ ] Dodać adaptery dostawców ze stałymi hostami HTTPS i osobną obsługą request/response/błędów.
- [ ] Dodać allowlistę metadanych: wejście vision, obsługiwane formaty, output cap, cykl życia modelu, źródło ceny i dozwolone źródło finansowania.
- [ ] Pokazywać dostawcę i źródło finansowania przed wysłaniem z rozszerzenia; brak cichego fallbacku.

**Koniec etapu:** dostawca obciąża użytkownika, Asc nie pobiera kredytów; klucz nie trafia do rozszerzenia/przeglądarki/logów.

### Etap F — dostęp przez subskrypcje dostawców

- [ ] Zapytać OpenAI o dostęp do hostowanego komercyjnego Sign in with ChatGPT; potwierdzić dozwolone requesty, katalog modeli, obrazy, prywatność, limity i UI.
- [ ] Jeśli nadal chcemy Claude Pro/Max, zapytać Anthropic o oficjalną ścieżkę third-party dla Asc. Nie używać tokenów Claude Code ani endpointów prywatnych.
- [ ] Jeśli dostępu brak, nie wspierać tych planów w Asc; pozostają oficjalne klucze API.

**Koniec etapu:** pisemne potwierdzenie kwalifikacji dostawcy oraz przetestowany i wspierany przepływ auth/inference.

## 10. Bramki przed uruchomieniem płatności

Płatności produkcyjne są wyłączone, dopóki:

1. Webhooki Stripe są zweryfikowane podpisem, idempotentne i uzgadniane; redirect nie grantuje usage.
2. Tożsamość konta/urządzenia, własność danych i limity abonamentu/kredytów są egzekwowane w backendzie.
3. Równoległe/retry inference nie wydaje kredytów podwójnie ani nie przekracza limitu miesięcznego.
4. Każdy płatny model vision ma potwierdzone wejście obrazu, raportowanie kosztu i ocenę jakości screenshotów.
5. Są ustawione limity drogich modeli i globalnego wydatku oraz alarmy.
6. Stripe test mode przeszedł testy subskrypcji/doładowań/zwrotów/sporów przed live mode.
7. Polska księgowość/prawo sprawdziły podatki, potwierdzenia/faktury, odstąpienie, wygaśnięcie/zwrot kredytów, prywatność i retencję.
8. Zdefiniowano eksport/usuwanie konta i rozmów, retencję screenshotów oraz backupów i revoke kluczy; sekretów i bajtów screenshotów nie ma w logach.

## 11. Decyzje do dalszego ustalenia

- Cena abonamentu Asc, dokładne minimum/maksimum jednego doładowania po weryfikacji limitów Stripe/OpenRouter, czy 10 000 zł ma limitować wartość kredytów czy całą płatność, i czy osobny limit salda jest potrzebny.
- Dokładna kwota osobnej opłaty serwisowej, czy dotyczy każdego doładowania, i jej traktowanie podatkowo/księgowo.
- Reset sztywny co 4 godziny czy rekomendowany limit kroczący; pula miesięczna jest wymagana niezależnie od wyboru.
- Cena i liczba planów, miesięczny kosztowy allowance, katalog modeli oraz czy użytkownik może jawnie wybrać kredyty po limicie abonamentu.
- Metody startowe w Polsce: same karty czy również BLIK/P24; polityka kart międzynarodowych.
- Decyzje prawne/księgowe dla salda PLN, zwrotów, wygaśnięcia, natychmiastowego zużycia, VAT i wymaganych dokumentów.
- Zatwierdzenie OpenAI SIWC dla hostowanego Asc i ewentualna zgoda Anthropic na użycie planu.
- Rzeczywisty koszt PostgreSQL, web hostingu, storage, monitoringu i email/auth po POC runtime. Workers jest kandydatem, ale jego opłata bazowa nie obejmuje PostgreSQL.

## 12. Źródła podstawowe

- Stripe: [cennik dla Polski](https://stripe.com/en-pl/pricing), [Stripe Billing](https://stripe.com/billing/pricing), [Stripe Tax](https://stripe.com/en-pl/tax/pricing), [Checkout Sessions](https://docs.stripe.com/api/checkout/sessions?how=), [waluty i limity kwot](https://docs.stripe.com/currencies), [eventy realizacji Checkout](https://docs.stripe.com/payments/existing-customers?platform=web&ui=stripe-hosted).
- OpenRouter: [ceny i opłaty](https://openrouter.ai/pricing), [warunki zakupu kredytów](https://openrouter.ai/terms), [live katalog modeli z obrazami](https://openrouter.ai/api/v1/models?input_modalities=image), [pola katalogu API](https://openrouter.ai/docs/api/api-reference/models/get-models), [przewodnik vision](https://openrouter.ai/blog/tutorials/send-image-to-llm/).
- OpenAI: [Sign in with ChatGPT](https://developers.openai.com/siwc), [wniosek o client ID](https://developers.openai.com/siwc/request-client-id), [obrazy wejściowe](https://developers.openai.com/api/docs/guides/images-vision?api-mode=chat), [bezpieczeństwo klucza API](https://developers.openai.com/api/reference/overview).
- Anthropic: [vision](https://docs.anthropic.com/en/docs/build-with-claude/vision), [status modeli](https://docs.anthropic.com/en/docs/about-claude/model-deprecations), [subskrypcja Claude a API](https://support.anthropic.com/en/articles/9876003-i-subscribe-to-a-paid-claude-ai-plan-why-do-i-have-to-pay-separately-for-api-usage-on-console).
- Polska/UE: [UOKiK o prawie odstąpienia](https://prawakonsumenta.uokik.gov.pl/prawo-odstapienia-od-umowy/wylaczenia-prawa-do-odstapienia/), [Ministerstwo Finansów o OSS/IOSS](https://podatki.gov.pl/pozostale/tax-free-vat-refund-vap-oss-i-ioss/punkt-kompleksowej-obslugi-oss-i-ioss), [definicja pieniądza elektronicznego UE](https://eur-lex.europa.eu/legal-content/en/ALL/?uri=CELEX%3A32009L0110).
- Kandydat hostingowy/storage: [cennik Cloudflare Workers](https://developers.cloudflare.com/workers/platform/pricing/), [cennik R2](https://developers.cloudflare.com/r2/pricing/), [presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/), [upload obiektów](https://developers.cloudflare.com/r2/objects/upload-objects/), [limity R2](https://developers.cloudflare.com/r2/platform/limits/), [spójność R2](https://developers.cloudflare.com/r2/reference/consistency/).

