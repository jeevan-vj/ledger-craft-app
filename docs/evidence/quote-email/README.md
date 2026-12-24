# Quote email and PDF details (2026-12-25)

Local run with synthetic data. The Resend request was captured on this machine, so no email was sent.

- `1440-quote.png`, `390-error.png`, `390-sent.png`: owner view, a failed send (the quote stays a draft) and the retry.
- `390-guest.png`: the emailed link opened in a signed-out browser, before accepting.
- `web-pdf.png`: first page of the PDF downloaded from the web app.
- `mobile-templates-static-render.png`: the HTML mobile prints, rendered in desktop Chromium. This is not a device capture.

## Server PDF attached to the email

- `server-pdf-45-lines.png`: the attachment from the real Worker entry point, run with Wrangler 4.177.0 local Browser Run. The Resend request was captured on this machine.
- `server-pdf-templates.png`: page one of the same HTML for all six templates, printed with local Chromium.
