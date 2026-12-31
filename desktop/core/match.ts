// Fuzzy search. A label containing the query ranks by where it starts; failing that, the query's letters may match in
// order. Only the first kind reports which part matched.

export interface Match {
  score: number;
  hit: [number, number] | null;
}

const wordStart = (text: string, i: number) => i === 0 || /[\s\-_./:>]/.test(text[i - 1]);

export function match(label: string, query: string): Match | null {
  const q = query.trim().toLowerCase();
  if (!q) {
    return { score: 0, hit: null };
  }
  const t = label.toLowerCase();
  const at = t.indexOf(q);
  if (at >= 0) {
    let i = at;
    for (let j = at; j >= 0; j = t.indexOf(q, j + 1)) {
      if (wordStart(t, j)) {
        i = j;
        break;
      }
    }
    const kind = i === 0 ? 3 : wordStart(t, i) ? 2 : 1;
    return { score: kind * 1000 - i, hit: [i, i + q.length] };
  }
  // Try word starts first, for initials.
  return inOrder(t, q, true) ?? inOrder(t, q, false);
}

function inOrder(t: string, q: string, starts: boolean): Match | null {
  let i = 0;
  let atStarts = 0;
  for (const c of q) {
    if (c === " ") {
      continue;
    }
    let found = -1;
    if (starts) {
      for (let j = i; j < t.length && found < 0; j++) {
        if (t[j] === c && wordStart(t, j)) {
          found = j;
        }
      }
    }
    if (found >= 0) {
      atStarts++;
    } else {
      found = t.indexOf(c, i);
    }
    if (found < 0) {
      return null;
    }
    i = found + 1;
  }
  return { score: atStarts * 10 - i / 100, hit: null };
}

const bareName = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Matches every word, or the whole query ignoring spaces and punctuation. */
export function isNamed(title: string, query: string) {
  const words = query.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  const [name, bare] = [title.normalize("NFKC").toLowerCase(), bareName(query)];
  return words.every((w) => name.includes(w)) || (!!bare && bareName(title).includes(bare));
}
