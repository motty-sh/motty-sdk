// The Hub's limits.calls, which a motty cannot read: every Jev and detector call counts toward it
export const CALLS = 50;

// Jev reads at most 32,000 tokens of state and one question, and the Hub never asks for more
const MOST = 28_000;
// About 20,000 characters of English, a chunk the detector reads well
const LEAST = 5_000;
// As many chunks as still fit the calls if Jev flags every one: a Jev call, a detector call each
const ALL_FLAGGED = Math.floor((CALLS - 1) / 2);
// In characters, longer than any name, address or number the detector looks for
const OVERLAP = 500;

// Unmeasured, since Jev's tokenizer is not published: about four ASCII characters to a token,
// three of another alphabet, and one Chinese, Japanese or Korean character
const tokensIn = (code: number) => (code < 0x80 ? 1 / 4 : code < 0x800 ? 1 / 3 : 1);

const isSpace = (character: string | undefined) => character !== undefined && /\s/.test(character);

// Never between the two halves of an emoji or another character past the first 65,536
function whole(text: string, at: number): number {
  const code = text.charCodeAt(at - 1);
  return code >= 0xd800 && code < 0xdc00 ? at - 1 : at;
}

// After the last line break past the middle, else the last space, else where the size runs out
function cutBefore(text: string, middle: number, end: number): number {
  const line = text.lastIndexOf("\n", end - 1);
  if (line >= middle) return line + 1;
  for (let at = end - 1; at >= middle; at--) if (isSpace(text[at])) return at + 1;
  return whole(text, end);
}

function cut(text: string, size: number): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let tokens = 0;
    let middle = start;
    let end = start;
    while (end < text.length && tokens + tokensIn(text.charCodeAt(end)) <= size) {
      tokens += tokensIn(text.charCodeAt(end));
      end++;
      if (tokens <= size / 2) middle = end;
    }
    if (end === text.length) return [...chunks, text.slice(start)];
    end = cutBefore(text, middle, end);
    chunks.push(text.slice(start, end));
    // A chunk is past its middle, longer than the overlap, so the next starts further on
    start = whole(text, end - OVERLAP);
  }
  return chunks;
}

/**
 * Every text a model would see, once, cut into chunks for Jev. They grow past the least size only
 * while there are more than fit the calls if all are flagged. Each starts the overlap back into the
 * one before, so a value shorter than the overlap is whole in one of them.
 */
export function chunked(texts: readonly string[]): string[] {
  const whole = [...new Set(texts)].filter((text) => text.trim() !== "").join("\n\n");
  let size = LEAST;
  let chunks = cut(whole, size);
  while (chunks.length > ALL_FLAGGED && size < MOST) {
    size = Math.min(MOST, Math.ceil(size * 1.25));
    chunks = cut(whole, size);
  }
  return chunks;
}
