import { gstReturnBoxRows, gstReturnBoxValueText, type GstReturnBoxValues } from './gstReturnBoxRows';

export function GstReturnBoxes({ boxes }: { boxes: GstReturnBoxValues }) {
  const rows = gstReturnBoxRows(boxes);
  return <div className="space-y-2">
    <table aria-label="GST return boxes for myIR" className="w-full text-sm">
      <caption className="mb-2 text-left font-semibold">GST return boxes (copy into myIR)</caption>
      <tbody>{rows.map((row) => <tr key={row.box} className="border-b border-border align-top">
        <th scope="row" className="py-2 pr-3 text-left font-medium whitespace-nowrap">Box {row.box}</th>
        <td className="py-2 pr-3 text-muted-foreground">{row.label}</td>
        <td className={row.value === null ? 'py-2 text-right font-semibold text-destructive whitespace-nowrap' : 'py-2 text-right font-semibold tabular-nums whitespace-nowrap'}>{row.value === null ? 'Needs review' : `NZD ${gstReturnBoxValueText(row)}`}</td>
      </tr>)}</tbody>
    </table>
    {rows.some((row) => row.value === null) && <p className="text-sm text-destructive">A box marked “Needs review” could not be worked out from the books. It is not zero; check the source records before filing.</p>}
  </div>;
}
