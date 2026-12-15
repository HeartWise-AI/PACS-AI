/**
 * Expected spreadsheet-cell rule for CSV exports.
 * A leading =, +, -, @, tab, or carriage return is text when prefixed with
 * a single quote before CSV quoting. Matches csvSafeCell in the viewer.
 */

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function spreadsheetText(original: unknown): string {
  const text = original === undefined || original === null ? '' : String(original);
  return FORMULA_PREFIX.test(text) ? `'${text}` : text;
}

/** RFC 4180 field parser used to read the downloaded CSV back into cells. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const input = text.startsWith('\uFEFF') ? text.slice(1) : text;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"') {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && input[index + 1] === '\n') {
        index += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function installDownloadCapture() {
  const blobs: string[] = [];
  const hrefs: string[] = [];

  Object.defineProperty(global, 'Blob', {
    writable: true,
    configurable: true,
    value: jest.fn().mockImplementation((content: BlobPart[]) => {
      blobs.push(String(content[0]));
      return { content };
    }),
  });

  Object.defineProperty(global, 'URL', {
    writable: true,
    configurable: true,
    value: {
      createObjectURL: jest.fn().mockReturnValue('blob:mock'),
      revokeObjectURL: jest.fn(),
    },
  });

  document.createElement = jest.fn().mockImplementation(() => {
    const link = {
      setAttribute: jest.fn((name: string, value: string) => {
        if (name === 'href') {
          hrefs.push(value);
        }
      }),
      click: jest.fn(),
      style: {},
    };
    return link;
  }) as typeof document.createElement;
  document.body.appendChild = jest.fn() as typeof document.body.appendChild;
  document.body.removeChild = jest.fn() as typeof document.body.removeChild;

  return {
    csvFromBlob(): string {
      const csv = blobs.at(-1);
      if (csv === undefined) {
        throw new Error('no CSV blob was downloaded');
      }
      return csv;
    },
    csvFromDataUrl(): string {
      const href = hrefs.at(-1);
      if (!href) {
        throw new Error('no download href was set');
      }
      const prefix = 'data:text/csv;charset=utf-8,';
      if (!href.startsWith(prefix)) {
        throw new Error(`unexpected download href: ${href.slice(0, 60)}`);
      }
      return decodeURI(href.slice(prefix.length));
    },
  };
}

export function cell(rows: string[][], firstColumn: string, index = 1): string | undefined {
  return rows.find(row => row[0] === firstColumn)?.[index];
}
