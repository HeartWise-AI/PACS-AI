import { escapeRegExp } from './escapeRegExp';

describe('escapeRegExp', () => {
  it('escapes the backslash and every other metacharacter', () => {
    expect(escapeRegExp('a\\b')).toBe('a\\\\b');
    expect(escapeRegExp('\\(')).toBe('\\\\\\(');
    const all = '\\^$.*+?()[]{}|/-é ';
    for (const flags of ['', 'u']) {
      expect(new RegExp(`^${escapeRegExp(all)}$`, flags).test(all)).toBe(true);
      expect(new RegExp(`^${escapeRegExp('\\d')}$`, flags).test('1')).toBe(false);
    }
  });
});
