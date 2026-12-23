import type { BankTransactionDto, BankTransactionSuggestion, InvoiceDto } from '@ledgercraft/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bankReconciliationApi } from '../api/bankReconciliationApi';
import { MatchPanel } from './MatchPanel';

const transaction = { id: 'row', bankAccountId: 'bank', type: 'credit', amount: '50.00', transactionDate: '2026-12-23', description: 'Receipt', reference: null, isReconciled: false } as BankTransactionDto;
const suggestion = (id: string, type: BankTransactionSuggestion['type'], description: string): BankTransactionSuggestion => ({
  id, type, description, amount: '50.00', date: '2026-12-23', reference: null, counterparty: null, score: 100, reasons: ['Exact amount match'], matchingRuleId: null, targetAccountId: null, contactId: null,
});

beforeEach(() => {
  vi.spyOn(bankReconciliationApi, 'openInvoices').mockResolvedValue([{ id: 'invoice', invoiceNumber: 'INV-1', customerName: 'Cafe', balanceDue: '50.00', dueDate: '2026-12-23' } as InvoiceDto]);
  vi.spyOn(bankReconciliationApi, 'accounts').mockResolvedValue([]);
  vi.spyOn(bankReconciliationApi, 'suggestions').mockResolvedValue({ transactionId: 'row', suggestions: [
    suggestion('payment', 'payment', 'Recorded payment for invoice INV-1'),
    suggestion('invoice', 'invoice', 'Invoice INV-1'),
  ] });
});
afterEach(() => vi.restoreAllMocks());

describe('MatchPanel recorded settlements', () => {
  it('offers no accept or save for a recorded payment, even after an invoice was drafted', async () => {
    const accept = vi.spyOn(bankReconciliationApi, 'accept');
    render(<MatchPanel transaction={transaction} bankAccounts={[]} open onOpenChange={vi.fn()} onChanged={vi.fn()} />);
    const recorded = await screen.findByText('Recorded payment for invoice INV-1');
    expect(screen.getByText('Already recorded')).toBeInTheDocument();
    expect(screen.getByText(/open the Statement sessions tab/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept suggestion' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Invoice INV-1'));
    expect(screen.getByRole('button', { name: 'Accept suggestion' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save reconciliation' })).toBeEnabled();

    fireEvent.click(recorded);
    expect(screen.queryByRole('button', { name: 'Accept suggestion' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save reconciliation' })).toBeDisabled();
    expect(accept).not.toHaveBeenCalled();
  });
});
