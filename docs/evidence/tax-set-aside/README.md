# Tax to set aside: evidence

Captured 25 December 2026 for issue #238 with a real browser, the real API and a throwaway local SQLite database. Nothing was mocked. Mobile pictures are the Expo **web** build at 390 px wide, not a phone.

Example business: GST registered from 1 October 2026, two-monthly, invoice basis. Sales before GST of $40,000 (20 October) and $20,000 (2 December), then $10,000 more (10 December).

| Step | Expected | Picture |
| --- | --- | --- |
| No business type chosen | GST only, no total, "Finish setup" | `01`, `02` |
| Negative amount typed | Refused with a clear message, nothing saved | `03`, `13` |
| Sole trader, $60,000 profit | GST $9,000.00 + income tax $10,220.50 = $19,220.50 | `04`, `05`, `06`, `07` |
| Last year's residual income tax $8,000 | Provisional tax $8,400.00 in three instalments, not added to the total | `04` |
| $10,000 more sales | GST +$1,500, income tax +$3,000, total $23,720.50 | `10`, `11`, `12` |
| $50,000 other income, $5,600 already paid | Tax $21,819.50, to set aside $16,219.50 | `08` |
| Changed to company | $70,000 at 28% = $19,600.00 | `09`, `14` |
| Read-only member | Sees the estimate, no form; a direct save gets 403 | `15` |

Hand check for sole trader, $60,000: $15,600 × 10.5% + $37,900 × 17.5% + $6,500 × 30% = $1,638.00 + $6,632.50 + $1,950.00 = $10,220.50.

Device checks pending: iOS and Android.
