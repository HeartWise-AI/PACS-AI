import fs from 'fs';
import path from 'path';
import {
  storedExpiry,
  storedExpiryReturnTo,
  storedSuspension,
  storedTenantId,
  storedToken,
} from './sessionStore';

const block = () =>
  (['getItem', 'setItem', 'removeItem'] as const).map(method =>
    jest.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    })
  );

afterEach(() => {
  jest.restoreAllMocks();
  localStorage.clear();
});

test('says apart a value, no value and a storage that cannot be read', () => {
  expect(storedToken.read()).toBeNull();
  expect(storedToken.write('synthetic-token')).toBe(true);
  expect(storedToken.read()).toBe('synthetic-token');
  block();
  expect(storedToken.read()).toBeUndefined();
  jest.restoreAllMocks();
  storedToken.remove();
  expect(storedToken.read()).toBeNull();
});

test('never throws, also when the storage object itself is refused', () => {
  block();
  expect(storedToken.write('synthetic-token')).toBe(false);
  expect(() => storedToken.remove()).not.toThrow();
  jest.restoreAllMocks();

  jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  expect(storedToken.read()).toBeUndefined();
  expect(storedToken.write('synthetic-token')).toBe(false);
  expect(() => storedToken.remove()).not.toThrow();
});

test('no other source file names the stored session or the reasons it ended', () => {
  const root = path.resolve(__dirname, '../../../..');
  const keys = [storedToken, storedExpiry, storedExpiryReturnTo, storedSuspension].map(
    ({ key }) => key
  );
  const named = new RegExp(`(['"\`])(${keys.join('|')})\\1|localStorage\\.(${keys.join('|')})\\b`);
  // With the key of an entry the storage could still be used directly.
  const direct = /torage\??\.(get|set|remove)Item\(\s*stored/;
  const found: string[] = [];
  let scanned = 0;
  const scan = (folder: string) => {
    for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, item.name);
      if (item.isDirectory()) {
        if (item.name !== 'node_modules' && item.name !== 'dist') {
          scan(file);
        }
      } else if (/\.[jt]sx?$/.test(item.name) && !/\.test\./.test(item.name)) {
        scanned += 1;
        const text = fs.readFileSync(file, 'utf8');
        if (named.test(text) || direct.test(text)) {
          found.push(path.relative(root, file));
        }
      }
    }
  };
  for (const group of ['extensions', 'modes', 'platform']) {
    for (const name of fs.readdirSync(path.join(root, group))) {
      const source = path.join(root, group, name, 'src');
      if (fs.existsSync(source)) {
        scan(source);
      }
    }
  }
  expect(scanned).toBeGreaterThan(1000);
  expect(found).toEqual(['extensions/pacs-ai-core/src/utils/sessionStore.ts']);
  expect(storedTenantId.key).toBe('tenantId');
});
