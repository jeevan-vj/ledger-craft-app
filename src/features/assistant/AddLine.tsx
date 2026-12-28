import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { itemsApi } from '@/features/items/api/itemsApi';
import type { ProposalLineDraft } from './assistantDraft';

/** Adds a line by tapping a saved item, or by naming new work. Its price is asked next if there is none. */
export function AddLine({ onAdd }: { onAdd: (line: ProposalLineDraft) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const field = useId();
  const items = useQuery({ queryKey: ['items', 'assistant-picker'], queryFn: () => itemsApi.list(), staleTime: 30_000, enabled: open, retry: false });
  const add = (line: ProposalLineDraft) => {
    onAdd(line);
    setOpen(false);
    setQuery('');
  };
  if (!open) {
    return (
      <Button type="button" variant="ghost" size="sm" className="-ml-3" onClick={() => setOpen(true)}>
        <Plus className="mr-1 h-4 w-4" aria-hidden="true" /> Add a line
      </Button>
    );
  }
  const typed = query.trim();
  const needle = typed.toLowerCase();
  const found = (items.data?.items ?? []).filter((item) => item.isActive !== false && (!needle || item.name.toLowerCase().includes(needle))).slice(0, 8);
  return (
    <div className="space-y-3 rounded-xl bg-muted/60 p-3" role="group" aria-label="Add a line">
      <Label htmlFor={field} className="sr-only">Find an item or type new work</Label>
      <Input id={field} autoFocus autoComplete="off" maxLength={200} placeholder="Find an item or type new work" value={query} onChange={(event) => setQuery(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        {found.map((item) => (
          <Button
            key={item.id}
            type="button"
            variant="outline"
            size="sm"
            className="h-auto min-h-10 max-w-full whitespace-normal rounded-full"
            onClick={() => add({ description: item.name.slice(0, 200), quantity: '1', rate: item.salePrice == null ? '' : item.salePrice.toFixed(2), unit: (item.unit ?? '').slice(0, 20), itemId: item.id })}
          >
            {item.name}{item.salePrice == null ? '' : ` · $${item.salePrice.toFixed(2)}`}
          </Button>
        ))}
        {typed && !found.some((item) => item.name.toLowerCase() === needle) ? (
          <Button type="button" variant="secondary" size="sm" className="h-auto min-h-10 max-w-full whitespace-normal rounded-full" onClick={() => add({ description: typed, quantity: '1', rate: '', unit: '', itemId: null })}>
            Add &ldquo;{typed}&rdquo;
          </Button>
        ) : null}
        <Button type="button" variant="ghost" size="sm" className="min-h-10" onClick={() => setOpen(false)}>Not now</Button>
      </div>
    </div>
  );
}
