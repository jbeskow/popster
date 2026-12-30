// Forgiving comparison of what a player typed or said with the right answer.

const WORDS: Record<string, string> = { 2: 'to', two: 'to', too: 'to', 4: 'for', four: 'for', u: 'you', r: 'are' };

function normalize(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/^(the|a) /, '')
    .split(' ').map((w) => WORDS[w] ?? w).join('');
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Allows about one wrong letter in five, and leaving out a part in brackets. */
export function matches(guess: string, answers: string[]): boolean {
  const g = normalize(guess);
  if (!g) return false;
  return answers.flatMap((a) => [a, a.replace(/\(.*?\)/g, '')]).map(normalize)
    .some((a) => a !== '' && distance(g, a) <= Math.floor(a.length / 5));
}
