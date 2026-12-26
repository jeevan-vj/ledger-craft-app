/** **bold**, `code` and "- " bullets, the same three the mobile app shows. Nothing else is markup. */
const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;
const BULLET = /^\s*[-•]\s+/;

function Inline({ line }: { line: string }) {
  return (
    <>
      {line.split(INLINE).map((piece, index) => {
        if (piece.length > 4 && piece.startsWith('**') && piece.endsWith('**')) return <strong key={index} className="font-semibold">{piece.slice(2, -2)}</strong>;
        if (piece.length > 2 && piece.startsWith('`') && piece.endsWith('`')) return <code key={index} className="rounded bg-muted px-1 text-sm">{piece.slice(1, -1)}</code>;
        return <span key={index}>{piece}</span>;
      })}
    </>
  );
}

export function RichText({ text }: { text: string }) {
  const lines = text.split('\n');
  const prose = 'max-w-[65ch] whitespace-pre-wrap text-base leading-relaxed text-foreground';
  if (!lines.some((line) => BULLET.test(line))) return <p className={prose}><Inline line={text} /></p>;
  const blocks: Array<{ list: boolean; lines: string[] }> = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const list = BULLET.test(line);
    const last = blocks.at(-1);
    if (last && list && last.list) last.lines.push(line.replace(BULLET, ''));
    else blocks.push({ list, lines: [list ? line.replace(BULLET, '') : line] });
  }
  return (
    <div className="space-y-1">
      {blocks.map((block, index) => (block.list ? (
        <ul key={index} className="max-w-[65ch] list-disc space-y-1 pl-5 text-base leading-relaxed text-foreground marker:text-primary">
          {block.lines.map((line, row) => <li key={row}><Inline line={line} /></li>)}
        </ul>
      ) : <p key={index} className={prose}><Inline line={block.lines[0]} /></p>))}
    </div>
  );
}
