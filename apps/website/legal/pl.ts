import type { Legal } from "./index";

export const privacy: Legal = {
  title: "Polityka prywatności",
  updated: "Ostatnia zmiana: 28 grudnia 2026",
  sections: [
    {
      heading: "Kto prowadzi Asc",
      text: [
        "Administratorem danych Twojego konta Asc jest operator Asc: {operator}.",
        "Asc to ta strona, Asc Desktop, rozszerzenie przeglądarki i łącznik panelu.",
      ],
    },
    {
      heading: "Co zostaje na Twoim komputerze",
      text: [
        "Rozmowy, zrzuty ekranu i kopie dołączonych plików są zapisywane na Twoim komputerze. Nie trafiają na serwer Asc i nie są szyfrowane, więc przeczyta je każdy, kto może otworzyć Twoje pliki.",
        "Zostają tam, dopóki nie usuniesz wątku. W Asc Desktop możesz też włączyć automatyczne usuwanie starych wątków. Codex i Claude Code zachowują własne kopie rozmów, których Asc nie usuwa.",
      ],
    },
    {
      heading: "Co trafia do dostawcy AI",
      text: [
        "Asc przekazuje Twoją wiadomość, dołączone obrazy, treść i nazwy dołączonych plików oraz rozmowę do programu Codex lub Claude Code na Twoim komputerze. Programy te wysyłają je do OpenAI lub Anthropic w ramach Twojego konta i umowy z tym dostawcą.",
        "Gdy propozycje pytań są włączone, nowy zrzut trafia do dostawcy od razu po dołączeniu do nowego wątku, jeszcze przed wysłaniem wiadomości. Propozycje wyłączysz w ustawieniach.",
        "Po odpowiedzi w Asc Desktop część Twojego ostatniego pytania i odpowiedzi trafia jeszcze raz do tego samego dostawcy, żeby mały model zaproponował następne pytanie. Nie ma w niej zrzutów ekranu. Wyłączysz to osobno w ustawieniach Asc Desktop.",
        "Jeśli w wątku dasz modelowi dostęp do komputera, może on też czytać pliki i strony potrzebne do odpowiedzi.",
      ],
    },
    {
      heading: "Co przechowuje konto",
      text: [
        "W Asc Desktop konto Asc nie jest wymagane. Gdy logujesz się przez Google lub GitHub, Asc otrzymuje Twoje imię i nazwisko lub nazwę, adres e-mail, zdjęcie oraz numer konta u tego dostawcy. Klucze dostępu od dostawcy są przechowywane w postaci zaszyfrowanej.",
        "Przy każdym logowaniu Asc zapisuje czas, adres IP i nazwę przeglądarki. Przy każdej połączonej aplikacji zapisuje jej nazwę i czas ostatniego użycia.",
        "Na koncie są też Twoje ustawienia: motyw, modele domyślne i ulubione, propozycje pytań i miejsca, w których otwierają się czaty.",
      ],
    },
    {
      heading: "Cel i podstawa",
      text: [
        "Asc używa tych danych, żeby Cię zalogować, połączyć Twoje aplikacje i zachować te same ustawienia na każdym komputerze. Jest to niezbędne do wykonania usługi, o którą prosisz.",
        "Adresy IP i zapisy logowań służą też ochronie kont przed nadużyciami i ograniczaniu liczby zapytań. To prawnie uzasadniony interes administratora.",
        "Asc nie sprzedaje danych, nie wyświetla reklam i nie używa narzędzi analitycznych.",
      ],
    },
    {
      heading: "Kto jeszcze otrzymuje dane",
      text: [
        "Strona działa na serwerach Vercel, a dane kont są w bazie PostgreSQL u dostawcy hostingu. W logowaniu bierze udział Google lub GitHub. Mogą oni przetwarzać dane poza Europejskim Obszarem Gospodarczym.",
        "Asc Desktop pyta GitHub o nowe wersje i pobiera je stamtąd, więc GitHub widzi Twój adres IP.",
        "Dyktowanie na macOS korzysta z rozpoznawania mowy Apple. Gdy macOS nie rozpoznaje Twojego języka offline, dźwięk trafia do Apple.",
      ],
    },
    {
      heading: "Jak długo",
      text: [
        "Logowanie na stronie wygasa po 7 dniach bez użycia, a połączenie aplikacji po 30 dniach. Zapisy wygasłych logowań są usuwane przy późniejszym sprzątaniu bazy.",
        "Pozostałe dane konta są przechowywane do jego usunięcia. Zrobisz to w panelu, w Ustawienia → Konto i dane. Rozmowy na Twoim komputerze zostaną.",
      ],
    },
    {
      heading: "Pliki cookie",
      text: [
        "Strona używa plików cookie tylko do utrzymania i ochrony logowania oraz do zapamiętania wybranego języka. Panel przechowuje też w przeglądarce swoje ustawienia i klucz łącznika.",
      ],
    },
    {
      heading: "Twoje prawa",
      text: [
        "Możesz zażądać kopii swoich danych, ich poprawienia, usunięcia lub przeniesienia, a także sprzeciwić się ich używaniu lub zażądać jego ograniczenia. Możesz też złożyć skargę do Prezesa Urzędu Ochrony Danych Osobowych (UODO).",
      ],
    },
  ],
  contact: "Pytania i żądania dotyczące danych:",
};

export const terms: Legal = {
  title: "Warunki korzystania",
  updated: "Ostatnia zmiana: 27 grudnia 2026",
  sections: [
    {
      heading: "Czym jest Asc",
      text: [
        "Asc pozwala zaznaczyć fragment ekranu i zapytać o niego model AI. Jest bezpłatny. Operator: {operator}. Korzystając z konta Asc, akceptujesz te warunki.",
      ],
    },
    {
      heading: "Czego potrzebujesz",
      text: [
        "Asc działa z programem Codex lub Claude Code zainstalowanym na Twoim komputerze i z Twoim własnym kontem w OpenAI lub Anthropic. Do każdego pytania stosują się ich warunki, limity i ceny.",
        "Do Asc logujesz się przez Google lub GitHub. Chroń to konto, bo otwiera ono także Twoje konto Asc.",
      ],
    },
    {
      heading: "Jak korzystać",
      text: [
        "Przechwytuj i wysyłaj tylko to, co wolno Ci udostępnić dostawcy AI. Uważaj na hasła, dane innych osób i poufne dokumenty.",
        "Nie używaj Asc do łamania prawa, atakowania jego serwerów lub kont ani do obchodzenia limitów.",
      ],
    },
    {
      heading: "Odpowiedzi i działania modelu",
      text: [
        "Modele AI popełniają błędy. Sprawdź odpowiedź, zanim na niej polegasz, zwłaszcza w sprawach zdrowia, prawa, pieniędzy i bezpieczeństwa.",
        "Gdy pozwalasz modelowi działać na komputerze, to Ty decydujesz, co może uruchomić. Przeczytaj prośbę, zanim ją zaakceptujesz.",
      ],
    },
    {
      heading: "Kod",
      text: [
        "Kod Asc jest dostępny na licencji MIT, która określa, co możesz z nim zrobić. Te warunki dotyczą strony i konta Asc.",
      ],
    },
    {
      heading: "Dostępność i odpowiedzialność",
      text: [
        "Asc jest udostępniany w takim stanie, w jakim jest. Może się zmienić, przestać działać na jakiś czas lub zostać zakończony i nie ma gwarancji, że zawsze będzie działać.",
        "W zakresie dozwolonym przez prawo operator nie odpowiada za szkody wynikłe z używania Asc. Nie ogranicza to praw, które przepisy dają konsumentom.",
      ],
    },
    {
      heading: "Zakończenie i zmiany",
      text: [
        "Konto możesz w każdej chwili usunąć w panelu, w Ustawienia → Konto i dane. Konto, które narusza te warunki, może zostać zablokowane.",
        "Gdy warunki się zmienią, nowa treść i jej data pojawią się na tej stronie.",
      ],
    },
  ],
  contact: "Pytania i reklamacje:",
};
