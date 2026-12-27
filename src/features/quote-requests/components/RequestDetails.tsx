import type { QuoteRequestDto } from '@ledgercraft/contracts';

/** What the requester sent. All of it is outside input, so it is only ever rendered as text. */
export function RequestDetails({ request }: { request: QuoteRequestDto }) {
  return (
    <div className="min-w-0 space-y-3">
      <p className="break-words text-sm text-muted-foreground">
        <a className="hover:underline" href={`mailto:${encodeURIComponent(request.email)}`}>{request.email}</a>
        {request.phone ? <> · {request.phone}</> : null}
      </p>
      <p className="max-w-[75ch] whitespace-pre-wrap break-words">{request.message}</p>
      {request.items.length > 0 ? (
        <ul className="space-y-1 text-sm" aria-label="Requested items">
          {request.items.map((item, index) => (
            <li key={index} className="break-words">
              <span className="font-semibold tabular-nums">{item.quantity} ×</span> {item.description}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
