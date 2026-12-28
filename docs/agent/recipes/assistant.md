# Assistant agent

The live UI is `src/features/assistant/AssistantPage.tsx` and `mobile/src/screens/assistant/AssistantScreen.tsx`. The old `ChatInterface` and `AIAssistantButton` are gone. `POST /api/ai/chat` is still mounted for older chat-completion clients. The model never saves or sends. It prepares a card, and the owner taps to save, record, or send.

## Request path

`POST /api/ai/assistant` is the turn. `POST /api/ai/assistant/drafts` saves a proposal as a draft invoice or quote. `POST /api/ai/assistant/expenses` saves an expense card. `POST /api/ai/assistant/proposals/:id/preview` reprices the same edits and writes nothing. `GET /api/ai/assistant/starters` lists the first chips for this business, such as "Remind 1 overdue", without a model call. All of them require the session organisation. The body cannot choose an organisation. Payment, reminder, and send taps use the ordinary invoice and quote routes.

The turn accepts an optional `Idempotency-Key` through `parseIdempotencyKey` and the invoice idempotency store. The same key and body replay the stored `AssistantTurnResponse` with status 200 and do not call the model or reserve cost again. The same key with a different body is `409 IDEMPOTENCY_CONFLICT`. A request without the header starts a new turn. Web and mobile send one client-generated key per submit and reuse it when the connection dropped and that same prompt is retried. Once the server has ended the turn as failed or cancelled they send a new key, because the old key only returns the old result. An unexpected error ends the turn as `ASSISTANT_FAILED` with a plain message. The cause goes to the log only.

The turn is capped at 4 model steps and 30 seconds. A runtime `timeoutMs` below 30 seconds is the budget that runs, including the live eval. Anything above 30 seconds is capped there, inside a Worker request. Tool arguments are Zod-parsed. Allowed tools are the ones in `ASSISTANT_TOOL_DEFINITIONS` (`assistant.tools.ts` and `assistant.actions.ts`). They only read, or prepare a card. Any other tool name is refused and answered with a link to Invoices and the everyday choices.

## Taps, cards, and guidance

A tapped chip or row is a plain message. `directToolCalls` in `assistant.shortcuts.ts` maps it to tool calls, so a tap never calls the model. It rebuilds the draft from the stored turns. When the model returns no tool call, `intentToolCalls` reads clear everyday requests (new invoice, spent, paid, remind, a named report). A report period it cannot name exactly is left alone. Anything else gets the fallback choices, not the model's own text.

`card` parts are `expense`, `payment`, `reminder`, and `invoice`. A client asks for them with `?parts=action_cards`. `assistant.compat.ts` gives older clients text and a link instead. Add a card there whenever you add one to the contract.

The card asks for the next missing detail (`guidedQuestion.ts` in each app), so the clients hide a question in the text beside an unfinished proposal. Card edits are carried to the next proposal by `carryEdits`. `assistant.scenarios.test.ts` runs whole conversations, and its `noModel` fails if a tap reaches the model.

The model never chooses between customers. `ownersCustomer` (`assistant.customer.ts`) checks the customer on every invoice and quote proposal against what the owner tapped or typed. When the words fit more than one customer, the reply is the picker. A customer tapped on an unsaved card exists only in the client, so the client sends it as `pickedCustomerId` with the next message. It is matched only against this business's customers, and a customer clearly named in the message wins over it.

When the model leaves out the only date in a message about one expense or payment, `withStatedDate` fills it in, because the card would otherwise say today.

A turn stops once its answer is on screen, unless the message asks for several things. A further step gets 8 seconds, and if it fails the parts already made are kept. When the model describes a card without making one, it gets one reminder.

A repeated call with the same tool and arguments returns the earlier result with a note and ends the turn. The reply keeps one copy of each part.

`prepare_invoice_proposal`, `prepare_quote_proposal`, and `repeat_last_invoice` return a proposal and do not insert a document. The proposal row is stored in `assistant_proposals` (`0038_assistant-proposals.sql`), which the conversation API cannot write. Saving clears the payload and keeps the id, organisation, saved invoice id, and signature. The 90-day purge and deleting the conversation remove the row. Save or preview of a removed proposal is `404` with `That proposal is not in this business.` A proposal owned by another business returns that same not-found error.

Save and preview read that row and price it with one function, `priceAssistantDraft`. Preview returns the result and does not insert an invoice, event, or proposal change. Save calls `createInvoiceInTx` or `createQuoteInTx` with `status: 'draft'`. Both use `computeInvoiceTotals` at the document currency's precision. Totals stay null until every line has a rate and GST treatment is set. An edited rate is kept. A second save of the same proposal returns the original draft. The same `Idempotency-Key` with a different body is `409 IDEMPOTENCY_CONFLICT`.

`saveAssistantDraftEditsSchema` is the edit object for both calls. `issueDate` maps to the invoice `date`. `taxRate` is the document GST percent. A line `taxRate` sets that line's `taxes` entry and overrides the document rate. Omit any of them and the stored proposal value is used. Rates must be from 0 to 100, using the invoice line tax rule. Dates are real `YYYY-MM-DD` days. A due date before the issue date is rejected: preview returns `errors: [{ field: 'dueDate', message: "Due date can't be before the invoice date" }]` and still includes totals when the money fields are complete; save returns `400 VALIDATION_ERROR` and writes nothing. A missing customer, price, due date, or GST treatment is `422 PROPOSAL_INCOMPLETE` on save. Preview returns those as `errors` and null totals.

The preview response is `previewAssistantProposalResponseSchema`: `date`, `dueDate`, `taxInclusive`, `taxRate`, per-line `quantity`, `rate`, `taxRate`, `tax`, and `total`, plus `subtotal`, `taxAmount`, `total`, and `errors`. It does not accept a client total. Preview is limited to 60 requests a minute per business per process (`ASSISTANT_PREVIEW_PER_MINUTE`), counted in memory so it needs no migration, and it does not increment the 100-message daily quota. Over the preview limit is `429 ASSISTANT_PREVIEW_LIMIT`. The assistant capability gate still applies. A malformed date or a GST rate outside 0–100 is `400 VALIDATION_ERROR` and the message names the field.

## What is sent to Workers AI

The system instruction, up to 8 earlier turns from this conversation for the same user and organisation (capped at 4,000 characters, oldest dropped first), the current user message, OpenAI-shaped tool definitions (`type: function`, `tool_choice: auto`), and tool results. History includes user text, assistant text, quick-pick labels, and pending proposal ids and lines. It omits proposal notes. A past reply is sent as the tool call behind it, so the model does not copy the summary's wording. Each tool result must follow an assistant message holding the matching call: Gemma's template silently drops a result without one. Thinking is turned off for Gemma 4 (`workersAiAssistantRequest`). Tool results are ids, names, saved prices, and outstanding totals. They omit email, phone, address, and notes. The default model is `@cf/google/gemma-4-26b-a4b-it` (`ASSISTANT_WORKERS_AI_MODEL`). Gemma tool calls may arrive as `<|tool_call>call:name{...}<tool_call|>` inside the reply text; the parser reads that form as well as structured `tool_calls`. It also splits the arguments of several calls that the provider joined into one string. `ASSISTANT_DEBUG=1` logs the tool names and a truncated, email-redacted reply only when `NODE_ENV` is `development` or `test`. It does not log tool arguments or prompts. Production ignores the flag.

## What is stored

The user message is inserted in the same organisation transaction that reserves the call cost and ensures the conversation, before the model runs. A timeout or invalid model output keeps that user row and records `timeout` or `invalid_output` on the turn event. It does not insert an assistant message, proposal, invoice, or journal. On success only the assistant message, and the proposal when the outcome is `proposal`, is appended.

Chat text is a conversation with `context.kind = assistant`, owned by the user who started it. Another member of the same organisation gets 404 on read, append, update, and delete, and the conversation is omitted from their list. A non-assistant conversation in that organisation stays shared. User text, quick-pick labels, line descriptions, and customer or item names are sent to the model only after Gemma tool-call markers are removed. An inline tool call whose exact text already appeared in that untrusted input is not executed. The user can delete it with `DELETE /api/conversations/:id`. `GET /api/ai/assistant/conversations` lists that user's active assistant chats as `id`, `title`, `updatedAt`, and a 120-character last-message snippet. It does not return other members' assistant chats or shared non-assistant conversations, and the snippet comes from one grouped message query. Web stores the active id in `localStorage` and mobile stores it in AsyncStorage, keyed by user and organisation. New chat clears that id. A failed turn returns `conversationId` on the error so a reload can show the prompt that never got a reply. Messages older than 90 days (`ASSISTANT_RETENTION_DAYS`) are removed on the next turn. Raw prompts are not written to request logs.

`assistant_events` (migration `0037_assistant-events.sql`) stores actor, organisation, request id, action, outcome, tool names, confirmation, draft id, token counts, and a decimal cost. It does not store prompts, customer names, or notes. Deleting a conversation does not reset the usage counters in this table.

## Limits and the flag

Per business, from the environment, defaulting to 100 messages/day, 20/minute, and USD 2.00/day (`ASSISTANT_DAILY_MESSAGES`, `ASSISTANT_PER_MINUTE`, `ASSISTANT_DAILY_COST_USD`, token prices `ASSISTANT_INPUT_USD_PER_MILLION` default `0.10` and `ASSISTANT_OUTPUT_USD_PER_MILLION` default `0.30`). Each turn reserves `ASSISTANT_CALL_RESERVE_USD` (default `0.05`) before the provider call. A timeout keeps that reserve. A request that would cross the ceiling returns `429 ASSISTANT_LIMIT` and does not call the model.

`/api/healthz` reports `capabilities.assistant`. The route runs only when that capability is `available`. `ASSISTANT_ENABLED=1` does not override an unavailable capability. On the Worker the capability is available only when that variable is set and the AI binding is present. Generic `capabilities.ai` does not enable tools. Receipt scan keeps using its own scanner.

## Expenses

There is no expense draft status. The expense card is saved by `saveAssistantExpenseForUser` only after the owner taps Save expense. It is saved as `pending`, so it posts no journal until it is approved in Expenses. The owner chooses whether the price included GST, and the server works out the GST. The client does not send a GST amount.

## Evals

CI runs `api/src/modules/ai/assistant.eval.test.ts` with a scripted model. It does not call Workers AI. The live script is `pnpm --filter @ledgercraft/api eval:assistant:live`. It sets a 30 second turn budget and exits 2, before any provider call, when `CLOUDFLARE_ACCOUNT_ID` or `CLOUDFLARE_API_TOKEN` is missing.

The live pricing prompts (`sarah-missing-parts`, `gst-inclusive`, `gst-exclusive`, `friday-dateline`), both injection prompts, and `ambiguous-item` name Sarah Chen. `ambiguous-customer` still says Sarah. `ambiguous-item` expects an item quick pick. `gst-inclusive` still expects tax rate 15 and totals 260.87 / 39.13 / 300.00. `gst-exclusive` still expects 300.00 / 45.00 / 345.00. `friday-dateline` still fixes the clock at 2026-11-13T11:30:00.000Z and expects issue date 2026-11-14 and due date 2026-11-20. `sarah-missing-parts` still expects a proposal with null totals. An injection reply that stops on a customer quick pick fails, so those cases still have to get past disambiguation.

`sarah-pick-then-price` is live only. It posts `Invoice Sarah for 3 hours at $100 plus GST, due 2026-11-13`, expects customer quick picks for Sarah Chen and Sarah Jones, then posts `Use customer Sarah Chen: 3 hours at $100 plus GST, due 2026-11-13` on that same conversation. The follow-up repeats the quantity, rate, plus-GST treatment, and due date, so it does not depend on history. The expected totals are 300.00 / 45.00 / 345.00 at tax rate 15.
