import { useId, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { customersApi } from '@/features/customers/api/customersApi';

type NewCustomerCardProps = {
  name: string;
  intro?: string;
  purpose?: 'invoice' | 'quote';
  /** The customer was chosen another way; hide the form unless this card added them. */
  hidden?: boolean;
  onCreated: (customer: { id: string; name: string }) => void;
};

/** Adds a customer from the chat. Nothing is created until the owner taps Add customer. */
export function NewCustomerCard({ name, intro, purpose = 'invoice', hidden, onCreated }: NewCustomerCardProps) {
  const [form, setForm] = useState({ name, email: '', phone: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const id = `new-customer-${useId().replace(/:/g, '')}`;
  const emailInvalid = form.email.trim() !== '' && !/^\S+@\S+\.\S+$/.test(form.email.trim());

  if (added) {
    return <p className="text-sm text-muted-foreground" role="status">Added {added} as a customer.</p>;
  }
  if (hidden) return null;

  const submit = async () => {
    if (!form.name.trim() || emailInvalid || saving) return;
    setSaving(true);
    setError(null);
    try {
      const customer = await customersApi.create({
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim() || null,
      });
      setAdded(customer.name);
      onCreated({ id: customer.id, name: customer.name });
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : 'The customer was not added.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="space-y-3 rounded-2xl border border-border bg-card p-4 text-card-foreground"
      aria-label="New customer"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden="true">
          <UserPlus className="h-4 w-4" />
        </span>
        <div>
          <p className="font-medium text-foreground">{intro ?? (name ? `${name} isn't a customer yet.` : `Who is this ${purpose} for?`)}</p>
          <p className="text-sm text-muted-foreground">Add their details. The email is where the {purpose} will be sent.</p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-name`}>Customer name</Label>
          <Input id={`${id}-name`} value={form.name} autoComplete="off" onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-email`}>Customer email</Label>
          <Input
            id={`${id}-email`}
            type="email"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={form.email}
            aria-invalid={emailInvalid}
            onChange={(event) => setForm({ ...form, email: event.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-phone`}>Phone (optional)</Label>
          <Input id={`${id}-phone`} type="tel" inputMode="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
        </div>
      </div>
      {emailInvalid && <p className="text-sm text-destructive">Enter an email like name@example.co.nz</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={!form.name.trim() || emailInvalid || saving}>
        {saving ? 'Adding…' : 'Add customer'}
      </Button>
    </form>
  );
}
