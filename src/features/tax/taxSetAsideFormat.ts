import { formatDocumentMoney } from '@ledgercraft/contracts';

export { TAX_SET_ASIDE_LABEL, formatSetAsideDate } from '@ledgercraft/contracts';
export const formatCurrencyMoney = (value: string) => formatDocumentMoney(value, 'NZD');
