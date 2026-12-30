import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { BankTransactionDetailsRequest, BankTransactionDto } from '@ledgercraft/contracts';
import { Download, FileDown, Paperclip, Plus, Printer, Scale, Upload } from 'lucide-react';
import { bankApi } from '@/features/bank/api/bankApi';
import { hasUnpostedAllocation } from '@/features/reconciliation/components/reconciliationMath';
import { UnpostedAllocation } from '@/features/reconciliation/components/UnpostedAllocation';
import { objectsApi } from '@/features/storage/api/objectsApi';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { toast } from 'sonner';

interface Props {
  transaction: BankTransactionDto | null;
  accountName?: string;
  currency?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => Promise<void>;
}

export function BankTransactionDetails({ transaction, accountName, currency = 'NZD', open, onOpenChange, onChanged }: Props) {
  const [attaching, setAttaching] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  if (!transaction) return null;
  const unposted = hasUnpostedAllocation(transaction);
  const changeOpen = (next: boolean) => { if (!next) { setAttaching(false); setFiles([]); } onOpenChange(next); };

  const duplicate = async () => {
    try { await bankApi.duplicateTransaction(transaction.id); toast.success('Transaction duplicated'); await onChanged(); changeOpen(false); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Could not duplicate transaction'); }
  };

  const downloadPdf = async () => {
    const { jsPDF } = await import('jspdf');
    const pdf = new jsPDF();
    pdf.setFontSize(18); pdf.text('Bank transaction', 20, 24);
    pdf.setFontSize(11);
    const rows = [
      ['Account', accountName ?? transaction.bankAccountId], ['Date', transaction.transactionDate],
      ['Description', transaction.description], ['Direction', transaction.type], ['Amount', `${currency} ${transaction.amount}`],
      ['Counterparty', transaction.counterparty ?? '—'], ['Reference', transaction.reference ?? '—'],
      ['Category', transaction.category ?? '—'], ['Source', transaction.source], ['Reconciled', transaction.isReconciled ? 'Yes' : 'No'],
    ];
    rows.forEach(([label, value], index) => pdf.text(`${label}: ${value}`, 20, 38 + index * 8));
    pdf.save(`Bank-transaction-${transaction.transactionDate}-${transaction.id.slice(0, 8)}.pdf`);
  };

  const saveFiles = async () => {
    setSaving(true);
    try {
      const attachments: BankTransactionDetailsRequest['attachments'] = [];
      for (const file of files) {
        const uploaded = await objectsApi.uploadFile(file, 'bank_attachment');
        if (!uploaded) throw new Error(`Could not upload ${file.name}`);
        attachments.push({ objectKey: uploaded.path, filename: file.name, contentType: file.type || 'application/octet-stream', size: file.size });
      }
      await bankApi.saveTransactionDetails(transaction.id, {
        splits: [],
        documentConnections: [],
        attachments,
      });
      toast.success('Files attached'); await onChanged(); changeOpen(false);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not attach these files'); }
    finally { setSaving(false); }
  };

  return <Dialog open={open} onOpenChange={changeOpen}><DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl sm:max-w-2xl">
    <DialogHeader><DialogTitle>{transaction.description}</DialogTitle><DialogDescription>{accountName} · {transaction.transactionDate}</DialogDescription></DialogHeader>
    {!attaching ? <div className="space-y-5 print:p-6">
      <div className="grid gap-3 rounded-2xl bg-muted p-4 sm:grid-cols-2"><Detail label="Amount" value={`${transaction.type === 'debit' ? '−' : '+'}${currency} ${transaction.amount}`} /><Detail label="Direction" value={transaction.type === 'credit' ? 'Income' : 'Expense'} /><Detail label="Counterparty" value={transaction.counterparty || '—'} /><Detail label="Reference" value={transaction.reference || '—'} /><Detail label="Category" value={transaction.category || 'Uncategorised'} /><Detail label="Status" value={transaction.isReconciled ? 'Reconciled' : 'Unreconciled'} /></div>
      {unposted ? <UnpostedAllocation transaction={transaction} currency={currency} onCleared={async () => { await onChanged(); changeOpen(false); }} /> : null}
      {!unposted && transaction.splits.length ? <Section title="Split allocation">{transaction.splits.map((split) => <Row key={split.id} label={split.category} value={`${currency} ${split.amount}`} />)}</Section> : null}
      {!unposted && transaction.documentConnections.length ? <Section title="Connected documents">{transaction.documentConnections.map((connection) => <Row key={connection.id} label={`${connection.documentType === 'invoice' ? 'Invoice' : 'Bill'} ${connection.documentNumber}`} value={`${currency} ${connection.amount}`} />)}</Section> : null}
      {transaction.attachments.length ? <Section title="Attachments">{transaction.attachments.map((attachment) => <button key={attachment.id} className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-muted" onClick={() => window.open(`/api/objects?key=${encodeURIComponent(attachment.objectKey)}`, '_blank')}><span>{attachment.filename}</span><Download className="h-4 w-4" /></button>)}</Section> : null}
      <div className="flex flex-wrap gap-2 print:hidden"><Button variant="outline" onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print</Button><Button variant="outline" onClick={() => void downloadPdf()}><FileDown className="mr-2 h-4 w-4" />Download PDF</Button>{transaction.source !== 'transfer' ? <Button variant="outline" onClick={() => void duplicate()}><Plus className="mr-2 h-4 w-4" />Duplicate</Button> : null}{transaction.source !== 'transfer' ? <Button variant="outline" onClick={() => setAttaching(true)}><Paperclip className="mr-2 h-4 w-4" />Attach files</Button> : null}{!transaction.isReconciled && !unposted ? <Button asChild><Link to="/reconciliation"><Scale className="mr-2 h-4 w-4" />Match in Reconciliation</Link></Button> : null}</div>
    </div> : <div className="space-y-6">
      <Section title="Attachments"><Label htmlFor="bank-attachments" className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border p-4"><Upload className="h-4 w-4" />Choose images or PDFs up to 1 MB each</Label><Input id="bank-attachments" className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple onChange={(event) => setFiles(Array.from(event.target.files ?? []))} />{files.map((file) => <Row key={`${file.name}-${file.size}`} label={file.name} value={`${Math.ceil(file.size / 1024)} KB`} />)}</Section>
      <DialogFooter><Button variant="outline" onClick={() => { setAttaching(false); setFiles([]); }}>Back</Button><Button disabled={saving || !files.length} onClick={() => void saveFiles()}>{saving ? 'Saving…' : 'Save files'}</Button></DialogFooter>
    </div>}
  </DialogContent></Dialog>;
}

function Detail({ label, value }: { label: string; value: string }) { return <div><p className="text-xs font-medium text-muted-foreground">{label}</p><p className="font-semibold tabular-nums">{value}</p></div>; }
function Row({ label, value }: { label: string; value: string }) { return <div className="flex items-center justify-between gap-4 py-2 text-sm"><span>{label}</span><span className="font-semibold tabular-nums">{value}</span></div>; }
function Section({ title, children }: { title: string; children: React.ReactNode }) { return <div><div className="mb-2 flex items-center gap-3"><h3 className="font-semibold">{title}</h3><Separator className="flex-1" /></div>{children}</div>; }
