# Biblioteka 🎮 Lulka & Miszki – samodzielna apka

To ta sama apka, którą dotąd otwierało się w Claude, tylko spakowana tak, żeby działała sama: na telefonie jak zwykła aplikacja (ikona na ekranie, pełny ekran, bez internetu) i bez konta Claude. Folder `app/` to gotowa strona: wystarczy ją wgrać na dowolny hosting HTTPS.

## Co jest w środku

- `index.html` – strona apki (dokładnie ta sama, co w artefakcie Claude) z dołączoną warstwą zgodności `claude-shim.js`.
- `claude-shim.js` – zastępuje to, co dawało Claude: bazę danych (zapis w przeglądarce, IndexedDB), rozmowy z Claude (przez klucz API Anthropic, opcjonalnie), pobieranie kopii zapasowej.
- `sw.js` – service worker: po pierwszym otwarciu apka działa bez internetu i sama wykrywa nowe wersje.
- `manifest.webmanifest`, ikony – instalacja na ekranie telefonu.
- `data/` – przewodniki („Szlaki”), spis tytułów, obrazek historii; `covers/` – okładki gier.

## Jak udostępnić apkę (hosting)

Apka musi być pod adresem **https://** (bez tego telefon nie zainstaluje jej i nie zadziała tryb offline). Trzy proste drogi, wszystkie darmowe:

1. **GitHub Pages** – repozytorium z zawartością folderu `app/` w głównym katalogu, potem Settings → Pages → „Deploy from a branch” → gałąź `main`, folder `/ (root)`. Adres: `https://TWOJA-NAZWA.github.io/NAZWA-REPO/`. Darmowe Pages wymagają publicznego repozytorium: lista gier i przewodniki będą widoczne dla każdego, kto zna adres (statusy, postępy i oceny są tylko na telefonach, nie w repozytorium). Uwaga: wszystkie strony jednego konta GitHub (`TWOJA-NAZWA.github.io/…`) dzielą w przeglądarce jedno „pochodzenie”, więc inna strona wgrana na to samo konto mogłaby odczytać zapisany tu klucz API i dane. Najlepiej trzymać na tym koncie tylko tę apkę albo wybrać Netlify/Cloudflare (osobny adres dla każdej strony).
2. **Netlify Drop** (app.netlify.com/drop) – przeciągasz folder `app/` w okno przeglądarki i dostajesz adres `https://cos-tam.netlify.app`.
3. **Cloudflare Pages** – „Upload assets”, też przez przeciągnięcie folderu.

Nowa wersja = wgrać folder `app/` jeszcze raz. Otwarta apka pokaże pasek „Jest nowa wersja apki” z przyciskiem Odśwież.

## Instalacja na telefonie

- **Android (Chrome):** otwórz adres, menu ⋮ → „Zainstaluj aplikację” albo „Dodaj do ekranu głównego”. W apce jest też przycisk „Zainstaluj apkę” w Moje → Ustawienia apki.
- **iPhone / iPad (Safari):** otwórz adres, przycisk Udostępnij (kwadrat ze strzałką) → „Do ekranu początkowego”. Potem uruchamiaj z ikony: wtedy apka ma pełny ekran i własne dane. Ważne: najpierw zainstaluj, a dopiero potem wczytuj kopię zapasową i zaznaczaj gry, bo apka z ikony ma na iPhonie osobne dane niż karta Safari (to, co zapiszesz w Safari, nie przeniesie się do zainstalowanej apki).
- **Komputer (Chrome, Edge):** ikona instalacji w pasku adresu.

Po pierwszym otwarciu apka pobiera wszystko (ok. 11 MB: strona, przewodniki, okładki), potem działa bez internetu.

## Dane

Statusy gier, odhaczone kroki przewodników, oceny, lista życzeń, notatki i ustawienia zapisują się **w apce, na tym urządzeniu** (IndexedDB przeglądarki). Nie ma konta ani synchronizacji między urządzeniami: żeby przenieść dane na drugi telefon, zrób kopię zapasową (Moje → Kopia zapasowa → „Pobierz kopię”) i wczytaj plik na drugim urządzeniu. Odinstalowanie apki albo wyczyszczenie danych strony w przeglądarce kasuje dane, więc kopia co jakiś czas jest dobrym pomysłem.

Dane z artefaktu w Claude nie przenoszą się same: wyeksportuj kopię w apce otwartej w Claude i wczytaj ją tutaj.

## Claude w apce (Zapytaj, Brat poleca, opisy gier)

Bez klucza apka działa normalnie, tylko bez rozmów z Claude (czat i „Zapytaj” w przewodnikach są schowane, Brat dobiera typy automatycznie). Żeby je włączyć:

1. Załóż konto w konsoli Anthropic (platform.claude.com), doładuj je kilkoma dolarami i utwórz klucz API (zaczyna się od `sk-ant-`).
2. W apce: Moje → Ustawienia apki → wklej klucz → Zapisz.

Klucz zostaje tylko w tej przeglądarce (localStorage) i jest wysyłany wyłącznie do api.anthropic.com. Każde pytanie kosztuje zwykle od ułamka grosza do kilkunastu groszy (model do wyboru w ustawieniach). Na publicznym hostingu to **nie jest klucz do udostępniania**: każdy, kto go ma, może używać Twojego konta, więc wpisuj go tylko na własnych urządzeniach i ustaw limit wydatków w konsoli Anthropic. Klucz leży w pamięci przeglądarki dla adresu apki, więc nie wgrywaj na to samo konto GitHub Pages innych stron (dzielą ten sam adres bazowy).

## Budowanie nowej wersji (dla Claude w kolejnej rozmowie)

W folderze projektu, po zwykłej budowie strony:

```
python3 scripts/merge_guides.py && python3 scripts/build_page.py
python3 scripts/build_app.py NN
```

Powstaje folder `app/`. Źródła warstwy zgodności i service workera są w `app_src/`, a manifest i ikony (icon/b64.txt) w projekcie; wszystko to wchodzi do paczki źródeł `src_bundle.json`. Z paczki brakuje tylko okładek: do `covers/` bierze się je z kopii zip, z repozytorium z apką albo z artefaktu (opublikowane pliki `covers/*.webp`). Testy: `node scripts/test_app.js app <folder na zrzuty>`.
