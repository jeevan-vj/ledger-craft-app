# Quote request webhook (2026-12-27)

Local run of the real Node API, Vite web app and a fresh SQLite database, with synthetic data. Quote email went to the
local dev outbox, so nothing was sent. This change is API only: there is no Requests screen yet, so the inbox is shown
as API responses.

- `01-other-website-form.png`, `02-other-website-sent.png`: a stand-in website whose own backend holds the key and calls the webhook.
- `03-api-responses.png`: recorded responses, laid out as a page. New request, retry, wrong key, customer, send, quoted status, revoked key.
- `04-customer-added.png`: the customer added from the request, in the web app.
- `05-draft-quote.png`, `06-quote-sent.png`: the quote made from the request, as a draft and after sending.
- `07-customer-view.png`: the quote's share link opened in a signed-out browser.
