/** @jest-environment node */
// The app's Tailwind theme replaces the default palette: a class of a missing
// colour (amber, emerald…) builds without an error and the text stays black.
import fs from 'fs';
import path from 'path';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import defaultColors from 'tailwindcss/colors';

const ROOT = path.resolve(__dirname, '../../..');
const APP = path.join(ROOT, 'platform/app');

const PALETTE = Object.getOwnPropertyNames(defaultColors)
  .filter(name => /^[a-z]+$/.test(name))
  .concat('primary', 'secondary');
const COLOUR_CLASS = new RegExp(
  '(?<![\\w-])(?:[a-z-]+:)*(?:text|bg|border(?:-[trblxy])?|ring(?:-offset)?|fill|stroke|from|via|to' +
    '|divide|outline|decoration|accent|caret|placeholder|shadow)' +
    `-(?:${PALETTE.join('|')})-\\d{2,3}(?:/(?:\\d+|\\[[^\\]\\s]+\\]))?(?![\\w/-])`,
  'g'
);

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : sourceFiles(file);
    }
    return /\.[jt]sx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [file] : [];
  });
}

/** The classes among `classes` for which the app's Tailwind build makes no CSS. */
async function withoutCss(classes: string[]): Promise<string[]> {
  // The config names its content relative to platform/app; only `classes` matter here.
  const config = jest.requireActual(path.join(APP, 'tailwind.config.js'));
  const built = await postcss([
    tailwindcss({ ...config, content: [{ raw: classes.join(' '), extension: 'html' }] }),
  ]).process('@tailwind utilities;', { from: undefined });
  const made = new Set<string>();
  built.root.walkRules(rule => {
    for (const [, name] of rule.selector.matchAll(/\.((?:\\.|[\w-])+)/g)) {
      made.add(name.replace(/\\(.)/g, '$1'));
    }
  });
  return classes.filter(name => !made.has(name));
}

test('a colour outside the theme is noticed', async () => {
  expect(await withoutCss(['text-amber-200', 'text-orange-200', 'bg-orange-300/10'])).toEqual([
    'text-amber-200',
  ]);
});

test('every colour class of the PACS-AI extensions exists in the build', async () => {
  const extensions = path.join(ROOT, 'extensions');
  const used = new Map<string, string>();
  fs.readdirSync(extensions)
    .filter(name => name.startsWith('pacs-ai-'))
    .flatMap(name => sourceFiles(path.join(extensions, name, 'src')))
    .forEach(file => {
      for (const [name] of fs.readFileSync(file, 'utf8').matchAll(COLOUR_CLASS)) {
        used.set(name, path.relative(extensions, file));
      }
    });
  expect(used.size).toBeGreaterThan(50);
  const missing = await withoutCss([...used.keys()]);
  expect(missing.map(name => `${name} (${used.get(name)})`)).toEqual([]);
});
