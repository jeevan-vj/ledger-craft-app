import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

export function ReconciliationWarnings({ warnings }: { warnings?: string[] }) {
  if (!warnings?.length) return null;
  return <Alert variant="destructive"><AlertTitle>Review before completing</AlertTitle><AlertDescription><ul className="list-disc pl-4 space-y-1">{warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}</ul></AlertDescription></Alert>;
}
