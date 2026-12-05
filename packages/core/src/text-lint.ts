// Task lint: a prompt should not share a content word with a key element's label, or it tests reading instead of
// discovery.

const STOP = new Set(('a an and are as at be but by can do for from have i if in into is it its me my no not ' +
  'of on or so that the then there this to too up was we what when where which who will with you your').split(' '));

export function stem(word: string): string {
  return word.replace(/(ing|ed|es|s|ly)$/, '').replace(/e$/, '');
}

export function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  return new Set(words.filter((w) => w.length > 2 && !STOP.has(w)).map(stem));
}

export function sharedContentWords(prompt: string, label: string): string[] {
  const p = contentWords(prompt);
  return [...contentWords(label)].filter((w) => p.has(w));
}
