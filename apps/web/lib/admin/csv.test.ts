import { describe, expect, it } from 'vitest';
import { MAX_CSV_BYTES, MAX_CSV_ROWS, parseCsv, sanitizePhone, validateResourceCsv } from './csv';

const HEADER = 'type,name,phone,address,lat,lng';

describe('parseCsv', () => {
  it('parses simple rows with line numbers', () => {
    expect(parseCsv('a,b\n1,2\n')).toEqual({
      records: [
        { line: 1, cells: ['a', 'b'] },
        { line: 2, cells: ['1', '2'] },
      ],
    });
  });
  it('handles CRLF, a BOM and a missing final newline', () => {
    const r = parseCsv('\uFEFFa,b\r\n1,2');
    expect(r.records).toEqual([
      { line: 1, cells: ['a', 'b'] },
      { line: 2, cells: ['1', '2'] },
    ]);
  });
  it('handles quoted fields with commas, escaped quotes and newlines, tracking the start line', () => {
    const r = parseCsv('a,b\n"x, y","say ""hi"""\n"two\nlines",z\nlast,row');
    expect(r.records.map((x) => x.cells)).toEqual([['a', 'b'], ['x, y', 'say "hi"'], ['two\nlines', 'z'], ['last', 'row']]);
    expect(r.records.map((x) => x.line)).toEqual([1, 2, 3, 5]);
  });
  it('skips blank lines but keeps empty cells', () => {
    const r = parseCsv('a,b,c\n\n,,\n');
    expect(r.records).toEqual([
      { line: 1, cells: ['a', 'b', 'c'] },
      { line: 3, cells: ['', '', ''] },
    ]);
  });
  it('reports an unterminated quote', () => {
    expect(parseCsv('a,b\n"oops,1').error).toMatch(/unterminated quote.*line 2/i);
  });
  it('does not interpret formula-looking cells', () => {
    expect(parseCsv('=1+1,@SUM(A1)').records[0]!.cells).toEqual(['=1+1', '@SUM(A1)']);
  });
});

describe('sanitizePhone', () => {
  it('keeps digits, plus, spaces, dashes, dots and brackets only', () => {
    expect(sanitizePhone('  +91 (98) 765-4321 ext<b>9</b> ')).toBe('+91 (98) 765-4321 9');
  });
  it('returns null for empty or over-long values', () => {
    expect(sanitizePhone('abc')).toBeNull();
    expect(sanitizePhone('1'.repeat(31))).toBeNull();
  });
});

describe('validateResourceCsv', () => {
  it('imports valid rows and normalises them', () => {
    const r = validateResourceCsv(`${HEADER}\nClinic, City Vet ,+91 1234,"1, Main St",19.07,72.87\n`);
    expect(r.fatal).toBeUndefined();
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([{ type: 'clinic', name: 'City Vet', phone: '+91 1234', address: '1, Main St', lat: 19.07, lng: 72.87 }]);
  });
  it('accepts reordered, differently cased headers', () => {
    const r = validateResourceCsv('LNG,Lat,Name,Type\n72.8,19.0,X,NGO');
    expect(r.rows).toEqual([{ type: 'ngo', name: 'X', phone: null, address: null, lat: 19, lng: 72.8 }]);
  });
  it('rejects a missing required column', () => {
    expect(validateResourceCsv('type,name,lat\nclinic,x,1').fatal).toMatch(/missing column.*lng/i);
  });
  it('reports invalid rows with line numbers and keeps the valid ones', () => {
    const csv = [
      HEADER,
      'clinic,Good,1,a,10,20',
      'zoo,Bad type,1,a,10,20',
      'clinic,,1,a,10,20',
      'clinic,Lat high,1,a,91,20',
      'clinic,Lng low,1,a,10,-181',
      'clinic,Not number,1,a,abc,20',
      'clinic,Short row',
      'ngo,Also good,,,-90,180',
    ].join('\r\n');
    const r = validateResourceCsv(csv);
    expect(r.rows.map((x) => x.name)).toEqual(['Good', 'Also good']);
    expect(r.errors.map((e) => e.line)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(r.errors[0]!.message).toMatch(/type/i);
    expect(r.errors[2]!.message).toMatch(/lat/i);
    expect(r.errors[3]!.message).toMatch(/lng/i);
  });
  it('warns when an unusable phone is dropped but still imports the row', () => {
    const r = validateResourceCsv(`${HEADER}
clinic,A,call me,,1,2
clinic,B,,,1,3`);
    expect(r.rows.map((x) => x.phone)).toEqual([null, null]);
    expect(r.warnings).toEqual([{ line: 2, message: expect.stringMatching(/phone/i) }]);
  });
  it('skips duplicate rows inside the file (same name, lat, lng)', () => {
    const r = validateResourceCsv(`${HEADER}\nclinic,A,,,1,2\nngo,A,,,1,2\nclinic,A,,,1,3`);
    expect(r.rows).toHaveLength(2);
    expect(r.duplicates).toBe(1);
  });
  it('enforces size and row limits', () => {
    expect(validateResourceCsv('x'.repeat(MAX_CSV_BYTES + 1)).fatal).toMatch(/too large/i);
    const many = [HEADER, ...Array.from({ length: MAX_CSV_ROWS + 1 }, (_, i) => `clinic,N${i},,,1,${i / 1000}`)].join('\n');
    expect(validateResourceCsv(many).fatal).toMatch(/at most/i);
  });
  it('reports an empty file', () => {
    expect(validateResourceCsv('').fatal).toMatch(/empty/i);
    expect(validateResourceCsv(HEADER).rows).toEqual([]);
  });
});

describe('validateResourceCsv place kinds', () => {
  it('accepts hospital and adoption', () => {
    const r = validateResourceCsv(['type,name,phone,address,lat,lng', 'hospital,H,,,19.1,72.8', 'adoption,A,,,19.2,72.9'].join('\n'));
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => x.type)).toEqual(['hospital', 'adoption']);
  });
});
