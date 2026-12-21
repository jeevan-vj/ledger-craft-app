import type { TaxReturnDto } from '@ledgercraft/contracts';
import { buildGstReturnHtml, gstReturnRows } from './gstReturnHtml';

const boxes = { '5': '13800.00', '6': '0.00', '7': '13800.00', '8': '1800.00', '9': '0.00', '10': '1800.00', '11': '3490.00', '12': '390.00', '13': '0.00', '14': '390.00', '15': '1410.00' };
const standard = {
  id: 'r', periodStart: '2026-04-01', periodEnd: '2026-05-31', totalSales: '13800.00', totalPurchases: '3490.00', gstOnSales: '1800.00', gstOnPurchases: '390.00', netGst: '1410.00', status: 'draft', irdReference: null,
  returnData: {
    preparation: { basis: 'invoice', dueDate: '2026-06-28' },
    gstCalculation: { settings: { taxId: '49091850', gstRegisteredFrom: '2026-04-01', gstAccountingBasis: 'invoice' }, warnings: ['Review one foreign-currency invoice before filing.'], myIrBoxes: boxes, fingerprint: 'a'.repeat(64), calculatedAt: '2026-06-01T00:00:00.000Z' },
  },
} as unknown as TaxReturnDto;
const disclaimer = 'EasyBizInvoice does not submit this return to IRD. File separately in myIR and retain the supporting books. This preparation is not tax advice or filing acceptance.';
const css = (html: string) => html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
const px = (rules: string, selector: string, property: string) => {
  const block = rules.match(new RegExp(`(?:^|})\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
  return block.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`))?.[1]?.trim();
};
const number = (value?: string) => Number.parseFloat(value ?? 'NaN');

describe('GST preparation PDF print layout', () => {
  it('prints every myIR box 5-15, the summary and the complete disclaimer', () => {
    const html = buildGstReturnHtml(standard);
    for (const key of Object.keys(boxes)) expect(html).toContain(`<td>myIR Box ${key}</td>`);
    expect(html).toContain('$1,410.00');
    expect(html).toContain('Saved net GST');
    expect(html).toContain(disclaimer);
    expect(gstReturnRows(standard)).toHaveLength(24);
  });

  it('uses deterministic compact A4 page margins instead of default print margins', () => {
    const rules = css(buildGstReturnHtml(standard));
    expect(px(rules, '@page', 'margin')).toBe('0');
    expect(px(rules, 'body', 'margin')).toBe('0');
    expect(number(px(rules, 'body', 'padding'))).toBeLessThanOrEqual(28);
  });

  it('keeps rows, heading and disclaimer compact but legible so a standard return fits one page', () => {
    const rules = css(buildGstReturnHtml(standard));
    const fontSize = number(px(rules, 'body', 'font-size') ?? px(rules, 'body', 'font')?.split(' ')[0]);
    expect(fontSize).toBeGreaterThanOrEqual(11); expect(fontSize).toBeLessThanOrEqual(12);
    expect(number(px(rules, 'h1', 'font-size'))).toBeLessThanOrEqual(18);
    expect(number(px(rules, 'td', 'padding'))).toBeLessThanOrEqual(5);
    const noteSize = number(px(rules, '.note', 'font-size'));
    expect(noteSize).toBeGreaterThanOrEqual(10); expect(noteSize).toBeLessThanOrEqual(11);
    expect(number(px(rules, '.note', 'margin-top'))).toBeLessThanOrEqual(12);
    // Rough A4 budget (842pt tall): padding + heading + 24 rows + disclaimer must stay well inside one page.
    const lineHeight = number(px(rules, 'body', 'line-height'));
    const row = fontSize * lineHeight + number(px(rules, 'td', 'padding')) * 2 + 1;
    const used = number(px(rules, 'body', 'padding')) * 2 + 18 * 1.2 + 12 + gstReturnRows(standard).length * row + 12 + noteSize * lineHeight * 3;
    expect(used).toBeLessThan(842 * 0.9);
  });

  it('never splits a row or the disclaimer across pages', () => {
    const rules = css(buildGstReturnHtml(standard));
    expect(px(rules, 'tr', 'break-inside')).toBe('avoid');
    expect(px(rules, '.note', 'break-inside')).toBe('avoid');
  });
});
