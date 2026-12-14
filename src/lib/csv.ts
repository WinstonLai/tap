// Spreadsheet-safe CSV cells & UTF-8 BOM output.
// Guards leading formula triggers even when preceded by spaces/newlines/control whitespace.
const FORMULA_PREFIX = /^(?:[\s]*[=+\-@|]|[\t\r\n])/;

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
