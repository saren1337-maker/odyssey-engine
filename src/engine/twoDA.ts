/* 2DA V2.0 reader/writer. Tables are plain text:
   2DA V2.0

   ID Name HP
   0 Scout 24
   **** */

export interface Parsed2DA {
  columns: string[];
  rows: (string | number)[][];
  rowCount: number;
}

export interface TwoDAError { line: number; message: string; }

function tokenizeLine(line: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    while (i < line.length && /\s/.test(line[i])) i++;
    if (i >= line.length) break;
    if (line[i] === '"') {
      i++;
      let s = '';
      while (i < line.length && line[i] !== '"') {
        if (line[i] === '\\' && i + 1 < line.length) { i++; s += line[i] === 'n' ? '\n' : line[i] === 't' ? '\t' : line[i]; i++; }
        else s += line[i++];
      }
      if (i < line.length && line[i] === '"') i++;
      out.push(s);
    } else {
      let s = '';
      while (i < line.length && !/\s/.test(line[i])) s += line[i++];
      out.push(s);
    }
  }
  return out;
}

function cellValue(raw: string): string | number {
  if (raw === '****') return '';
  if (raw.trim() !== '' && /^-?\d+(\.\d+)?$/.test(raw.trim())) return Number(raw);
  return raw;
}

/** Parse without throwing. `line` is 1-based. */
export function tryParse2DA(text: string): { table: Parsed2DA | null; error: TwoDAError | null } {
  const rawLines = text.replace(/\r\n?/g, '\n').split('\n');
  // strip comments outside quotes (simple approach: a token starting with //)
  const lines: { text: string; no: number }[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    let line = rawLines[i];
    // remove comment markers that are not inside quotes
    let inQ = false, cut = -1;
    for (let j = 0; j < line.length; j++) {
      if (line[j] === '"') inQ = !inQ;
      if (!inQ && line[j] === '/' && line[j + 1] === '/') { cut = j; break; }
    }
    if (cut >= 0) line = line.slice(0, cut);
    const t = line.trim();
    if (t) lines.push({ text: line, no: i + 1 });
  }
  if (lines.length === 0) return { table: null, error: { line: 1, message: 'Table is empty. Start with "2DA V2.0".' } };
  const first = lines[0];
  if (!/^2DA\s+V\d+(\.\d+)?$/i.test(first.text.trim())) {
    return { table: null, error: { line: first.no, message: 'First line must be "2DA V2.0".' } };
  }
  let idx = 1;
  if (idx >= lines.length) return { table: null, error: { line: first.no, message: 'Missing column header row.' } };
  let columns = tokenizeLine(lines[idx].text);
  idx++;
  if (columns.length === 0) return { table: null, error: { line: lines[idx - 1].no, message: 'Column header row is empty.' } };
  if (columns[0].toUpperCase() !== 'ID') columns = ['ID', ...columns];
  const seen = new Set<string>();
  for (let c = 0; c < columns.length; c++) {
    const key = columns[c].toLowerCase();
    if (seen.has(key)) return { table: null, error: { line: lines[idx - 1].no, message: `Duplicate column name "${columns[c]}".` } };
    seen.add(key);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(columns[c])) return { table: null, error: { line: lines[idx - 1].no, message: `Invalid column name "${columns[c]}". Use letters, digits and underscores.` } };
  }
  const dataRows: (string | number)[][] = [];
  let terminated = false;
  for (; idx < lines.length; idx++) {
    const { text: line, no } = lines[idx];
    const t = line.trim();
    if (t.startsWith('****')) { terminated = true; break; }
    const tokens = tokenizeLine(line);
    if (tokens.length === 0) continue;
    if (!/^-?\d+$/.test(tokens[0])) {
      return { table: null, error: { line: no, message: `Row must start with a numeric ID, found "${tokens[0]}".` } };
    }
    const id = Number(tokens[0]);
    const rest = tokens.slice(1);
    if (rest.length > columns.length - 1) {
      return { table: null, error: { line: no, message: `Row ${id} has ${rest.length} values but only ${columns.length - 1} value columns exist. Quote strings that contain spaces.` } };
    }
    const row: (string | number)[] = [id];
    for (let c = 1; c < columns.length; c++) row.push(cellValue(rest[c - 1] ?? '****'));
    dataRows.push(row);
  }
  if (!terminated) {
    // Be forgiving, but flag the missing terminator only if no rows were parsed; otherwise accept.
    if (dataRows.length === 0) return { table: null, error: { line: lines[lines.length - 1].no, message: 'No data rows found. End the table with "****".' } };
  }
  const ids = new Set<number>();
  for (const row of dataRows) {
    if (ids.has(Number(row[0]))) return { table: null, error: { line: lines[0].no, message: `Duplicate row ID ${row[0]}.` } };
    ids.add(Number(row[0]));
  }
  return { table: { columns, rows: dataRows, rowCount: dataRows.length }, error: null };
}

export function stringify2DA(table: Parsed2DA): string {
  const fmt = (v: string | number): string => {
    if (typeof v === 'number') return String(v);
    if (v === '') return '****';
    if (/^-?\d+(\.\d+)?$/.test(v) && !/^0\d/.test(v)) return v;
    if (/^[^\s"]+$/.test(v)) return v;
    return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
  };
  const out: string[] = ['2DA V2.0', ''];
  out.push(table.columns.join(' '));
  for (const row of table.rows) out.push(row.map(fmt).join(' '));
  out.push('****', '');
  return out.join('\n');
}

export function lookup2DA(table: Parsed2DA, column: string, rowId: number): string | null {
  const ci = table.columns.findIndex(c => c.toLowerCase() === column.toLowerCase());
  if (ci < 0) return null;
  const row = table.rows.find(r => Number(r[0]) === rowId);
  if (!row) return null;
  return String(row[ci] ?? '');
}
