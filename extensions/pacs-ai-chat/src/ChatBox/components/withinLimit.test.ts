import { withinLimit } from './ReportCard';

const MAX = 4000;

test('text added at the start and a change at the end: nothing is taken, nothing is cut', () => {
  const before = `Fonction VG normale.\n${'a'.repeat(3930)}\nSténose critique de 95 %.`;
  const added = `Antécédents : ${'x'.repeat(40)}\n`;
  for (const after of [`${before}\n`, `${before.slice(0, -4)}%.`, `${before.slice(0, -1)}!`]) {
    const value = added + after;
    expect(value.length).toBeGreaterThan(MAX);
    for (const caret of [added.length, value.length, null]) {
      expect(withinLimit(value, before, MAX, caret).text).toBe(before);
    }
  }
});

test('a replaced selection is taken only when the result fits', () => {
  const before = `${'a'.repeat(3900)} fin`;
  const replaced = (length: number) => `${'a'.repeat(3890)}${'b'.repeat(length)} fin`;
  expect(withinLimit(replaced(106), before, MAX, 3996).text).toBe(replaced(106));
  expect(withinLimit(replaced(107), before, MAX, 3997).text).toBe(before);
});

test('a text over the limit can only be shortened', () => {
  const before = `${'a'.repeat(30)}bcd`;
  expect(withinLimit(`${'a'.repeat(30)}d`, before, 20, 30).text).toBe(`${'a'.repeat(30)}d`);
  expect(withinLimit(`${'a'.repeat(30)}xd`, before, 20, 31).text).toBe(before);
  expect(withinLimit(`${'a'.repeat(30)}xyz`, before, 20, 33).text).toBe(before);
});

test('an emoji is never cut in two', () => {
  const near = 'a'.repeat(MAX - 1);
  // Without room for all of it, it is refused; with other text, that text is kept.
  expect(withinLimit(`aaaaa😀${near.slice(5)}`, near, MAX, 7)).toEqual({ text: near, caret: null });
  const text = near.slice(1);
  expect(withinLimit(`aaaaax😀${text.slice(5)}`, text, MAX, 8)).toEqual({
    text: `aaaaax${text.slice(5)}`,
    caret: 6,
  });
  // Replaced by emoji that begin and end with the same half (U+1F389: D83C DF89).
  const party = `${'a'.repeat(3995)}\u{1F389}`;
  const replaced = `${'a'.repeat(3995)}\u{1F300}xxxx\u{1F789}`;
  expect(withinLimit(replaced, party, MAX, replaced.length).text).toBe(party);
  // Added beside an emoji that shares a half with it.
  const fits = `${'a'.repeat(3995)}\u{1F300}\u{1F389}`;
  expect(withinLimit(`${fits}`, party, MAX, 3997).text).toBe(fits);
  expect(withinLimit(`${'a'.repeat(3995)}\u{1F300}xx\u{1F389}`, party, MAX, 3999)).toEqual({
    text: `${'a'.repeat(3995)}\u{1F300}x\u{1F389}`,
    caret: 3998,
  });
});

/** The same numbers at each run (mulberry32). */
function randomNumbers(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}

test('random edits near the limit: no text outside of the edit is lost', () => {
  const max = 60;
  const seen = { taken: 0, cut: 0, refused: 0 };
  for (let seed = 1; seed <= 20000; seed++) {
    const random = randomNumbers(seed);
    // Few letters: what is added often reads like what is beside it.
    const text = (length: number) => Array.from({ length }, () => 'ab\n'[random(3)]).join('');
    const before = text(max - 15 + random(20));
    const from = random(before.length + 1);
    const kind = seed % 3;
    const to = kind === 1 ? from + random(before.length - from + 1) : from;
    const added = text(1 + random(30));
    const [head, tail] = [before.slice(0, from), before.slice(to)];
    let value = head + added + tail;
    let kept = [head, tail];
    if (kind === 2) {
      // A second change, of up to 3 characters, somewhere after the first.
      const second = random(tail.length + 1);
      const end = Math.min(tail.length, second + random(4));
      const also = text(random(4));
      value = head + added + tail.slice(0, second) + also + tail.slice(end);
      kept = [head, tail.slice(0, second), tail.slice(end)];
    }
    const place = head.length + added.length;
    const caret = [place, place, value.length, null][random(4)];
    const { text: result, caret: cutAt } = withinLimit(value, before, max, caret);
    if (result === before) {
      expect(cutAt).toBeNull();
      seen.refused++;
      continue;
    }
    // What was not edited is there, in its order; an insertion that was cut leaves all the text.
    const at = kept.reduce(
      (after, part) => (after < 0 ? after : result.indexOf(part, after) + part.length),
      0
    );
    const isKept = result.startsWith(head) && result.endsWith(kept[kept.length - 1]) && at >= 0;
    const isCutInsertion = Array.from({ length: before.length + 1 }, (_, i) => i).some(
      i =>
        result.startsWith(before.slice(0, i)) &&
        result.endsWith(before.slice(i)) &&
        result.length >= before.length
    );
    expect({ seed, isKept: result === value ? isKept : isCutInsertion }).toEqual({
      seed,
      isKept: true,
    });
    if (before.length <= max) {
      expect(result.length).toBeLessThanOrEqual(max);
    } else {
      expect(result.length).toBeLessThan(before.length);
    }
    if (result === value) {
      expect(cutAt).toBeNull();
    } else {
      // The caret is after what was kept: without that part, the text is what it was.
      const keptFrom = cutAt! - (result.length - before.length);
      expect(result.slice(0, keptFrom) + result.slice(cutAt!)).toBe(before);
    }
    seen[result === value ? 'taken' : 'cut']++;
  }
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(500);
});
