import React, { useEffect, useState } from 'react';
import { csvRow } from '@/lib/csv';
import type { CSVParseResult } from '@/services/csvTransactionParser';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Eye,
  ArrowLeft,
  Upload,
  AlertCircle,
  CheckCircle,
  Calendar,
  DollarSign,
  FileText,
  TrendingUp,
  TrendingDown,
  AlertTriangle
} from 'lucide-react';
import { BankAccount, ImportedTransaction, TransactionImportConfig, TransactionImportResult } from '@/types/bankTransaction';
import { transactionImportService } from '@/services/transactionImportService';
import { toast } from 'sonner';

interface ImportPreviewProps {
  parseResult: CSVParseResult;
  bankAccount: BankAccount;
  onImportConfirm: (result: TransactionImportResult) => void;
  onBack: () => void;
}

export function ImportPreview({
  parseResult,
  bankAccount,
  onImportConfirm,
  onBack
}: ImportPreviewProps) {
  const [selectedTransactions, setSelectedTransactions] = useState<Set<number>>(
    new Set(parseResult.transactions.map((_, index: number) => index))
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Rows the server will skip because they are already stored. They cannot be
  // unticked and are always sent, so it can count them against the stored rows.
  const [alreadyImported, setAlreadyImported] = useState<Set<number>>(new Set());
  const [checking, setChecking] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);

  useEffect(() => {
    let current = true;
    setChecking(true);
    setCheckFailed(false);
    transactionImportService.getExistingTransactions(bankAccount.id)
      .then((existing) => {
        if (current) setAlreadyImported(new Set(transactionImportService.detectDuplicates(parseResult.transactions, existing)));
      })
      .catch(() => { if (current) setCheckFailed(true); })
      .finally(() => { if (current) setChecking(false); });
    return () => { current = false; };
  }, [bankAccount.id, parseResult.transactions]);

  const isSelected = (index: number) => selectedTransactions.has(index) && !alreadyImported.has(index);
  const newCount = parseResult.transactions.length - alreadyImported.size;
  const selectedCount = parseResult.transactions.filter((_, index: number) => isSelected(index)).length;
  const repeatedRows = (parseResult.duplicates ?? []).reduce((total, group) => total + group.indices.filter((index) => !alreadyImported.has(index)).length, 0);

  const handleTransactionToggle = (index: number) => {
    const newSelected = new Set(selectedTransactions);
    if (newSelected.has(index)) {
      newSelected.delete(index);
    } else {
      newSelected.add(index);
    }
    setSelectedTransactions(newSelected);
  };

  const handleSelectAll = () => {
    if (selectedCount === newCount) {
      setSelectedTransactions(new Set());
    } else {
      setSelectedTransactions(new Set(parseResult.transactions.map((_, index: number) => index)));
    }
  };

  const handleImport = async () => {
    if (selectedCount === 0) {
      setError('Please select at least one transaction to import.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      // Prepare selected transactions for import
      const transactionsToImport = parseResult.transactions.filter(
        (_, index: number) => isSelected(index) || alreadyImported.has(index)
      );

      const csvData = prepareCsvDataForImport(transactionsToImport);

      const config: TransactionImportConfig = {
        bankAccountId: bankAccount.id,
        fileType: 'csv',
        csvMapping: { date: 'date', description: 'description', amount: 'amount', type: 'type', balance: 'balance', reference: 'reference', merchant: 'merchant' },
        dateFormat: 'YYYY-MM-DD',
        skipDuplicates: true,
      };

      const result = await transactionImportService.importTransactions(csvData, config);

      if (result.success) {
        toast.success(`Successfully imported ${result.importedCount} transactions`);
        onImportConfirm(result);
      } else {
        setError(result.errors.join('; ') || 'Import failed');
      }
    } catch (error) {
      console.error('Import failed:', error);
      setError(error instanceof Error ? error.message : 'Import failed');
    } finally {
      setLoading(false);
    }
  };

  const prepareCsvDataForImport = (transactions: ImportedTransaction[]): string => [
    csvRow(['date', 'description', 'amount', 'type', 'balance', 'reference', 'merchant']),
    ...transactions.map((row) => csvRow([row.date, row.description, String(row.amount), row.type, row.balance, row.reference, row.merchant])),
  ].join('\n');

  const formatAmount = (amount: number, currency: string = bankAccount.currency) => {
    return new Intl.NumberFormat('en-NZ', {
      style: 'currency',
      currency: currency,
    }).format(amount);
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-NZ', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  };

  // Parsed amounts are always positive; the type says which way the money moved.
  const signedAmount = (t: ImportedTransaction) => (t.type === 'debit' ? -Math.abs(t.amount) : t.amount);

  const getTransactionIcon = (amount: number) => {
    return amount >= 0 ? (
      <TrendingUp className="w-4 h-4 text-green-600" />
    ) : (
      <TrendingDown className="w-4 h-4 text-red-600" />
    );
  };

  const getAmountColor = (amount: number) => {
    return amount >= 0 ? 'text-green-600' : 'text-red-600';
  };

  const calculateSummary = () => {
    const selected = parseResult.transactions.filter(
      (_, index: number) => isSelected(index)
    );

    const totalCredit = selected
      .filter((t: ImportedTransaction) => signedAmount(t) >= 0)
      .reduce((sum: number, t: ImportedTransaction) => sum + t.amount, 0);

    const totalDebit = selected
      .filter((t: ImportedTransaction) => signedAmount(t) < 0)
      .reduce((sum: number, t: ImportedTransaction) => sum + Math.abs(t.amount), 0);

    const netAmount = totalCredit - totalDebit;

    return {
      count: selected.length,
      totalCredit,
      totalDebit,
      netAmount,
    };
  };

  const summary = calculateSummary();

  return (
    <div className="space-y-6">
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* Summary Card */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Eye className="w-5 h-5" />
            Import Preview
          </CardTitle>
          <CardDescription>
            Review and select transactions to import into {bankAccount.accountName}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-4">
            <div className="text-center p-4 bg-blue-50 rounded-lg">
              <div className="text-2xl font-bold text-blue-600">
                {summary.count}
              </div>
              <div className="text-sm text-blue-700">
                Selected Transactions
              </div>
            </div>

            <div className="text-center p-4 bg-green-50 rounded-lg">
              <div className="text-2xl font-bold text-green-600">
                {formatAmount(summary.totalCredit)}
              </div>
              <div className="text-sm text-green-700">
                Total Credits
              </div>
            </div>

            <div className="text-center p-4 bg-red-50 rounded-lg">
              <div className="text-2xl font-bold text-red-600">
                {formatAmount(summary.totalDebit)}
              </div>
              <div className="text-sm text-red-700">
                Total Debits
              </div>
            </div>

            <div className="text-center p-4 bg-gray-50 rounded-lg">
              <div className={`text-2xl font-bold ${getAmountColor(summary.netAmount)}`}>
                {formatAmount(summary.netAmount)}
              </div>
              <div className="text-sm text-gray-700">
                Net Amount
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Transaction List */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>Transactions ({parseResult.transactions.length})</CardTitle>
            <div className="flex items-center gap-2">
              <Checkbox
                id="select-all"
                checked={newCount > 0 && selectedCount === newCount}
                disabled={newCount === 0}
                onCheckedChange={handleSelectAll}
              />
              <label htmlFor="select-all" className="text-sm font-medium cursor-pointer">
                Select All
              </label>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-[400px]">
            <div className="space-y-2">
              {parseResult.transactions.map((transaction: ImportedTransaction, index: number) => (
                <div
                  key={index}
                  className={`flex items-center gap-4 p-4 rounded-lg border ${
                    isSelected(index)
                      ? 'border-primary bg-primary/5'
                      : 'border-border hover:bg-muted/50'
                  } transition-colors`}
                >
                  <Checkbox
                    aria-label={`Import ${transaction.description}`}
                    checked={isSelected(index)}
                    disabled={alreadyImported.has(index)}
                    onCheckedChange={() => handleTransactionToggle(index)}
                  />

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <span className="flex min-w-0 items-center gap-2 font-medium">
                            <span className="shrink-0">{getTransactionIcon(signedAmount(transaction))}</span>
                            <span className="min-w-0 break-words">{transaction.description}</span>
                          </span>
                          {alreadyImported.has(index) && (
                            <Badge variant="outline" className="shrink-0 text-xs">
                              Already imported
                            </Badge>
                          )}
                          {transaction.category && (
                            <Badge variant="secondary" className="text-xs">
                              {transaction.category}
                            </Badge>
                          )}
                        </div>

                        <div className="flex items-center gap-4 text-sm text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <Calendar className="w-3 h-3" />
                            {formatDate(transaction.date)}
                          </span>

                          {transaction.merchant && (
                            <span className="truncate">
                              {transaction.merchant}
                            </span>
                          )}

                          {transaction.reference && (
                            <span className="text-xs bg-muted px-2 py-1 rounded">
                              Ref: {transaction.reference}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="text-right">
                        <div className={`text-lg font-semibold ${getAmountColor(signedAmount(transaction))}`}>
                          {formatAmount(signedAmount(transaction))}
                        </div>

                        {transaction.balance !== undefined && (
                          <div className="text-sm text-muted-foreground">
                            Balance: {formatAmount(transaction.balance)}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}

              {parseResult.transactions.length === 0 && (
                <div className="text-center py-8 text-muted-foreground">
                  <FileText className="w-12 h-12 mx-auto mb-4 opacity-50" />
                  <p>No transactions found in the file</p>
                </div>
              )}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* Warnings and Information */}
      {alreadyImported.size > 0 && (
        <Alert>
          <CheckCircle className="h-4 w-4" />
          <AlertDescription>
            {alreadyImported.size === 1 ? '1 row is' : `${alreadyImported.size} rows are`} already imported and will be skipped.
          </AlertDescription>
        </Alert>
      )}

      {repeatedRows > 1 && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            {repeatedRows} rows in this file look the same as another row. All of them will be imported. Untick any that are not real transactions.
          </AlertDescription>
        </Alert>
      )}

      {checkFailed && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            Could not check which rows are already imported. They will still be skipped when you import.
          </AlertDescription>
        </Alert>
      )}

      {parseResult.errors && parseResult.errors.length > 0 && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            {parseResult.errors.length} rows had parsing errors and were excluded from the preview.
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="pt-6">
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>• Transactions will be automatically categorized based on merchant and description</p>
            <p>• Rows already imported into this account will be skipped</p>
            <p>• You can review and edit imported transactions later in the Bank Accounts section</p>
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack} className="flex items-center gap-2">
          <ArrowLeft className="w-4 h-4" />
          Back
        </Button>

        <Button
          onClick={handleImport}
          disabled={selectedCount === 0 || loading || checking}
          className="flex items-center gap-2"
        >
          {loading ? (
            <>
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-current"></div>
              Importing...
            </>
          ) : (
            <>
              <Upload className="w-4 h-4" />
              {checking ? 'Checking for duplicates…' : `Import ${selectedCount} Transactions`}
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
