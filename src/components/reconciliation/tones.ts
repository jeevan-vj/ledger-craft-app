/** Status colours for the reconciliation screens. Each pair meets WCAG AA on its surface in light and dark mode. */
export const tone = {
  positive: 'text-green-800 dark:text-green-400',
  negative: 'text-red-700 dark:text-red-400',
  info: 'text-blue-700 dark:text-blue-400',
  positiveSurface: 'bg-green-50 dark:bg-green-950/40',
  negativeSurface: 'bg-red-50 dark:bg-red-950/40',
  infoSurface: 'bg-blue-50 dark:bg-blue-950/40',
  positiveBadge: 'bg-green-100 text-green-800 hover:bg-green-100 dark:bg-green-950 dark:text-green-300 dark:hover:bg-green-950',
  negativeBadge: 'bg-red-100 text-red-800 hover:bg-red-100 dark:bg-red-950 dark:text-red-300 dark:hover:bg-red-950',
  warningBadge: 'bg-amber-100 text-amber-800 hover:bg-amber-100 dark:bg-amber-950 dark:text-amber-300 dark:hover:bg-amber-950',
  neutralBadge: 'bg-muted text-foreground hover:bg-muted',
} as const;

/** Row in a bank line, book entry or suggested match list. */
export function rowTone(state: 'reconciled' | 'selected' | 'idle'): string {
  if (state === 'reconciled') return `${tone.positiveSurface} border-green-200 dark:border-green-900`;
  if (state === 'selected') return `${tone.infoSurface} border-blue-400 dark:border-blue-500`;
  return 'bg-card border-border hover:border-primary/50';
}
