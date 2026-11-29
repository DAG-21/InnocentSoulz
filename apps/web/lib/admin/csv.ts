import { HELPER_TYPES } from 'shared';

export const MAX_CSV_BYTES = 256 * 1024;
export const MAX_CSV_ROWS = 1000;

export interface CsvRecord {
  /** 1-based line where the record starts (a quoted field may span several lines). */
  line: number;
  cells: string[];
}

/** RFC 4180 style parser: quoted fields, commas and newlines inside quotes, "" escapes, CRLF/LF, BOM. Never evaluates anything. */
export function parseCsv(input: string): { records: CsvRecord[]; error?: string } {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = '';
  let inQuotes = false;
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let quoteLine = 1;

  const endCell = () => {
    cells.push(cell);
    cell = '';
  };
  const endRecord = () => {
    endCell();
    const blank = cells.length === 1 && cells[0] === '' && !quoted;
    if (!blank) records.push({ line: recordLine, cells });
    cells = [];
    quoted = false;
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (c === '\n') line++;
        cell += c;
      }
    } else if (c === '"' && cell === '') {
      inQuotes = true;
      quoted = true;
      quoteLine = line;
    } else if (c === ',') {
      endCell();
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRecord();
      line++;
      recordLine = line;
    } else {
      cell += c;
    }
  }
  if (inQuotes) return { records, error: `Unterminated quote starting on line ${quoteLine}.` };
  if (cell !== '' || cells.length > 0 || quoted) endRecord();
  return { records };
}

/** Keeps digits, +, spaces, dashes, dots and brackets; null when nothing useful is left. */
export function sanitizePhone(raw: string): string | null {
  const cleaned = raw.replace(/[^0-9+()\-.\s]/g, '').replace(/\s+/g, ' ').trim();
  return /\d/.test(cleaned) && cleaned.length <= 30 ? cleaned : null;
}

export interface ResourceRow {
  type: string;
  name: string;
  phone: string | null;
  address: string | null;
  lat: number;
  lng: number;
}
export interface RowError {
  line: number;
  message: string;
}
export interface ResourceCsvResult {
  rows: ResourceRow[];
  errors: RowError[];
  /** Rows that are imported, but with something dropped (an unusable phone number). */
  warnings: RowError[];
  /** Rows skipped because an earlier row in the file has the same name, lat and lng. */
  duplicates: number;
  fatal?: string;
}

const REQUIRED = ['type', 'name', 'lat', 'lng'] as const;
const NUMBER = /^-?\d{1,3}(\.\d{1,12})?$/;

/** Validates a directory CSV (columns type,name,phone,address,lat,lng; phone and address optional). Pure. */
export function validateResourceCsv(text: string): ResourceCsvResult {
  const result: ResourceCsvResult = { rows: [], errors: [], warnings: [], duplicates: 0 };
  if (text.length > MAX_CSV_BYTES) {
    return { ...result, fatal: `File is too large (limit ${MAX_CSV_BYTES / 1024} KB).` };
  }
  const parsed = parseCsv(text);
  if (parsed.error) return { ...result, fatal: parsed.error };
  const [header, ...data] = parsed.records;
  if (!header) return { ...result, fatal: 'The file is empty.' };
  const columns = header.cells.map((h) => h.trim().toLowerCase());
  const missing = REQUIRED.filter((c) => !columns.includes(c));
  if (missing.length > 0) return { ...result, fatal: `Missing column: ${missing.join(', ')}.` };
  if (data.length > MAX_CSV_ROWS) return { ...result, fatal: `At most ${MAX_CSV_ROWS} rows are allowed per import.` };

  const idx = (name: string) => columns.indexOf(name);
  const seen = new Set<string>();
  for (const rec of data) {
    const fail = (message: string) => result.errors.push({ line: rec.line, message });
    if (rec.cells.length !== columns.length) {
      fail(`Expected ${columns.length} columns, found ${rec.cells.length}.`);
      continue;
    }
    const get = (name: string) => (idx(name) >= 0 ? rec.cells[idx(name)]!.trim() : '');
    const type = get('type').toLowerCase();
    const name = get('name');
    const latRaw = get('lat');
    const lngRaw = get('lng');
    if (!(HELPER_TYPES as readonly string[]).includes(type)) {
      fail(`Unknown type "${get('type')}" (use ${HELPER_TYPES.join(', ')}).`);
    } else if (name === '' || name.length > 200) {
      fail('Name is required (200 characters at most).');
    } else if (!NUMBER.test(latRaw) || Math.abs(Number(latRaw)) > 90) {
      fail('Lat must be a number from -90 to 90.');
    } else if (!NUMBER.test(lngRaw) || Math.abs(Number(lngRaw)) > 180) {
      fail('Lng must be a number from -180 to 180.');
    } else if (get('address').length > 500) {
      fail('Address is too long (500 characters at most).');
    } else {
      const lat = Number(latRaw);
      const lng = Number(lngRaw);
      const key = `${name}|${lat}|${lng}`;
      if (seen.has(key)) {
        result.duplicates++;
        continue;
      }
      seen.add(key);
      const phone = sanitizePhone(get('phone'));
      if (phone === null && get('phone') !== '') {
        result.warnings.push({ line: rec.line, message: 'Phone number is not usable and was left empty; the row was still imported.' });
      }
      result.rows.push({ type, name, phone, address: get('address') || null, lat, lng });
    }
  }
  return result;
}
