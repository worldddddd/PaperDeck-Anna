/** Costs are Anna credit units (CU) inside Anna and US dollars on the web build. */
export function costNum(n: number, digits = 1): string {
  return __WEB__ ? '$' + n.toFixed(n < 0.1 ? 4 : 2) : n.toFixed(digits);
}
export const COST_UNIT = __WEB__ ? '' : ' CU';
export const costText = (n: number, digits = 1) => costNum(n, digits) + COST_UNIT;
/** An estimate, in words; the price can be unknown (NaN) on the web build. */
export const aboutCost = (n: number) => (Number.isNaN(n) ? '费用取决于所选模型' : `约 ${costText(n)}`);
