# FinGuard - budżet domowy w Home Assistant

Aplikacja otwiera się z paska bocznego HA („Finanse”). Dostęp chroni logowanie Home Assistant,
add-on nie wystawia żadnego portu na zewnątrz.

Jako add-on serwer przyjmuje tylko ruch z proxy ingress HA (172.30.32.2), bezpośrednie wejście
na port dostaje 403. Poza HA (zwykły docker) bez hasła słucha tylko na localhost; do użycia w sieci:
`docker run -e FINGUARD_PASSWORD=<hasło> -p 8099:8099 -v finguard:/data finguard` (logowanie w przeglądarce).

## Instalacja

1. Ustawienia → Aplikacje → Sklep z aplikacjami → ⋮ → Repozytoria → dodaj
   `https://github.com/Adexion/financial-live`.
2. Odśwież sklep, otwórz „FinGuard” → Zainstaluj (HA buduje obraz z tagu z `build.yaml`, kilka minut).
3. Włącz „Pokaż na pasku bocznym” i uruchom.

Wydanie nowej wersji: podbij `version` w `ha-addon/config.yaml` i `FINGUARD_REF` w `ha-addon/build.yaml`
(np. `1.2.0` / `v1.2.0`), wypchnij tag `v1.2.0`; HA pokaże „Aktualizuj”.

## Dane

- Baza: `/data/finguard-db.json` (wspólna dla telefonu i komputera). Gdy dwa urządzenia zapiszą
  zmiany jednocześnie, drugie dostaje pytanie, którą wersję zostawić (nic nie jest nadpisywane po cichu).
- Kopia poprzedniego stanu z każdego dnia ze zmianami: `/data/backups/` (ostatnie 30 kopii).
- Kopia zapasowa Home Assistant obejmuje te pliki automatycznie.

## Kategoryzacja AI (opcjonalnie, darmowa)

Transakcje, których reguły nie rozpoznały („Inne Wydatki”), można przypisać przyciskiem **AI**
w zakładce transakcji. Każda zaakceptowana odpowiedź zapisuje się jako reguła sprzedawcy, więc
model jest pytany tylko raz o danego sprzedawcę. Ręczna zmiana kategorii też tworzy regułę.

Działa z każdym serwerem zgodnym z API OpenAI (`/v1/chat/completions`):

| Opcja | Gdzie liczy | Prywatność | `llm_base_url` | `llm_model` |
|---|---|---|---|---|
| **Ollama na PC/serwerze w domu** (zalecane) | lokalnie | dane nie wychodzą z domu | `http://192.168.1.50:11434/v1` | `qwen2.5:7b` |
| Ollama na samym HA (N100 / mini-PC) | lokalnie | j.w. | `http://<host-addonu-ollama>:11434/v1` | `qwen2.5:3b` |
| Groq (darmowy limit, sprawdzone) | chmura | opisy transakcji idą do dostawcy | `https://api.groq.com/openai/v1` | `openai/gpt-oss-120b` |
| Google Gemini (darmowy limit) | chmura | j.w.; darmowy plan może służyć do trenowania modeli | `https://generativelanguage.googleapis.com/v1beta/openai` | aktualny model „Flash” z listy w AI Studio |

Dla chmury wpisz klucz w `llm_api_key`. Na Raspberry Pi lokalny model będzie bardzo wolny,
wtedy lepiej postawić Ollamę na komputerze w sieci domowej.

Ollama na innym komputerze musi słuchać w sieci: `OLLAMA_HOST=0.0.0.0` i `ollama pull qwen2.5:7b`.
