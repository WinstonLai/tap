// Spreadsheet-safe CSV cells & UTF-8 BOM output.
// Guards leading formula triggers even when preceded by C0 control characters, spaces, or newlines.
const FORMULA_PREFIX = /^(?:[\x00-\x1f\s]*[=+\-@|]|[\t\r\n])/;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (FORMULA_PREFIX.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push(r.map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
