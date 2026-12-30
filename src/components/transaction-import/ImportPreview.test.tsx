import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ImportPreview } from './ImportPreview';
import { transactionImportService } from '@/services/transactionImportService';
import { parseCSVTransactions } from '@/services/csvTransactionParser';
import type { BankAccount, BankTransaction } from '@/types/bankTransaction';
vi.spyOn(transactionImportService, 'importTransactions');
vi.spyOn(transactionImportService, 'getExistingTransactions');
const imported = { success: true, importedCount: 1, duplicatesSkipped: 0, errors: [], transactions: [] };
beforeEach(() => { vi.clearAllMocks(); vi.mocked(transactionImportService.importTransactions).mockResolvedValue(imported); vi.mocked(transactionImportService.getExistingTransactions).mockResolvedValue([]); });
const bank: BankAccount = { id: 'bank', accountName: 'Operating', accountNumber: '1', bankName: 'Bank', accountType: 'checking', currency: 'NZD', openingBalance: 0, currentBalance: 0, isActive: true };
it('preserves debit direction, ISO date and quoted descriptions when importing parsed rows', async () => {
 render(<ImportPreview bankAccount={bank} parseResult={{ success: true, errors: [], transactions: [{ date: '2026-04-12', description: 'Software, yearly', amount: 20, type: 'debit' }] }} onImportConfirm={vi.fn()} onBack={vi.fn()} />);
 fireEvent.click(await screen.findByRole('button', { name: 'Import 1 Transactions' }));
 await waitFor(() => expect(transactionImportService.importTransactions).toHaveBeenCalled());
 const [csv, config] = vi.mocked(transactionImportService.importTransactions).mock.calls[0];
 expect(config.fileType).toBe('csv');
 const parsed = await parseCSVTransactions(csv, config.csvMapping, config.dateFormat);
 expect(parsed.errors).toEqual([]);
 expect(parsed.transactions).toEqual([expect.objectContaining({ date: '2026-04-12', description: 'Software, yearly', amount: 20, type: 'debit' })]);
});

const csv = 'date,description,amount,type\n2026-10-12,PARKING,46,debit\n2026-10-12,PARKING,46,debit\n2026-10-13,RENT,500,debit';
const mapping = { date: 'date', description: 'description', amount: 'amount', type: 'type' };
const stored: BankTransaction = { id: 'stored', bankAccountId: 'bank', transactionDate: '2026-10-12', description: 'PARKING', amount: 46, type: 'debit', isReconciled: false, createdAt: '', updatedAt: '' };
const preview = async () => render(<ImportPreview bankAccount={bank} parseResult={await parseCSVTransactions(csv, mapping, 'YYYY-MM-DD')} onImportConfirm={vi.fn()} onBack={vi.fn()} />);
const sentRows = () => vi.mocked(transactionImportService.importTransactions).mock.calls[0][0].split('\n').slice(1);

it('imports identical rows in one file and says so', async () => {
 await preview();
 expect(await screen.findByText(/2 rows in this file look the same/)).toBeInTheDocument();
 expect(screen.queryByText('Already imported')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Import 3 Transactions' }));
 await waitFor(() => expect(sentRows()).toHaveLength(3));
});

it('marks what is already imported, and still sends it so the server skips the right rows', async () => {
 vi.mocked(transactionImportService.getExistingTransactions).mockResolvedValue([stored]);
 await preview();
 expect(await screen.findByText('1 row is already imported and will be skipped.')).toBeInTheDocument();
 expect(screen.getAllByText('Already imported')).toHaveLength(1);
 const parking = screen.getAllByRole('checkbox', { name: 'Import PARKING' });
 expect(parking[0]).toBeDisabled(); expect(parking[1]).toBeChecked();
 fireEvent.click(screen.getByRole('checkbox', { name: 'Import RENT' }));
 fireEvent.click(screen.getByRole('button', { name: 'Import 1 Transactions' }));
 await waitFor(() => expect(sentRows()).toHaveLength(2));
});

it('cannot import when every row is already there, and still imports if the check fails', async () => {
 vi.mocked(transactionImportService.getExistingTransactions).mockResolvedValue([stored, { ...stored, id: 'b' }, { ...stored, id: 'c', transactionDate: '2026-10-13', description: 'RENT', amount: 500 }]);
 const first = await preview();
 expect(await screen.findByRole('button', { name: 'Import 0 Transactions' })).toBeDisabled();
 first.unmount();
 vi.mocked(transactionImportService.getExistingTransactions).mockRejectedValue(new Error('offline'));
 await preview();
 expect(await screen.findByText(/Could not check which rows/)).toBeInTheDocument();
 expect(screen.getByRole('button', { name: 'Import 3 Transactions' })).toBeEnabled();
});

it('shows money out as money out', async () => {
 await preview();
 const total = await screen.findByText('Total Debits');
 expect(total.parentElement).toHaveTextContent('592.00');
 expect(screen.getByText('Total Credits').parentElement).toHaveTextContent('$0.00');
});
