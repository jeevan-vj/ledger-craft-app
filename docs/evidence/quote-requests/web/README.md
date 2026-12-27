# Quote requests web screens (2026-12-28)

Local run of the real Node API, Vite web app and a fresh SQLite database, with synthetic data. The flow was driven in
Chromium: create a key, post two requests to the webhook, dismiss one, quote the other, save it. New keys are masked in
the screenshots. Desktop is 1440x900 and phone is 390x844; `08` is a full-page capture.

- `01-empty`: Requests with nothing in it yet.
- `02-settings-key`: Settings, Website requests, with a key that has just been created.
- `03-quotes`: the Quotes page with the count of new requests.
- `04-requests`: two new requests.
- `05-create-quote`, `08-priced`: the quote started from a request, then with a price added.
- `06-revoke`, `07-keys`: confirming a revoke, and the keys afterwards.
- `09-saved-quote`: the saved draft.
- `10-quoted`: the Quoted tab, desktop only.
- `11-already-quoted`: opening the same request again after it has a quote.
