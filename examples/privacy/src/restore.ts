import type { Chunk } from "@mottyjs/core";
import { PLACEHOLDER } from "./redact/placeholders";

type Said = Extract<Chunk, { type: "text" | "reasoning" | "refusal" | "toolCall" }>;

// What could still grow into a placeholder at the end of what has arrived
const UNFINISHED = /\[[A-Z]*(?:_\d*)?$/;

function isSaid(chunk: Chunk): chunk is Said {
  return (
    chunk.type === "text" ||
    chunk.type === "reasoning" ||
    chunk.type === "refusal" ||
    chunk.type === "toolCall"
  );
}

const laneOf = (chunk: Said) =>
  chunk.type === "toolCall" ? `call ${chunk.id}` : `${chunk.type} ${chunk.block ?? ""}`;

const textOf = (chunk: Said) => (chunk.type === "toolCall" ? chunk.arguments : chunk.text);

const saying = (chunk: Said, text: string): Said =>
  chunk.type === "toolCall" ? { ...chunk, arguments: text } : { ...chunk, text };

// The name comes with a call's first fragment only
function rest(chunk: Said, text: string): Said {
  if (chunk.type !== "toolCall") return { ...chunk, text };
  const { name, ...fragment } = chunk;
  return { ...fragment, arguments: text };
}

/**
 * Puts the real values back as the answer streams. Each text holds back only a tail that could be
 * the start of a placeholder. A placeholder that was never assigned is left as it is. Values go in
 * JSON-escaped where the text is JSON: a function tool's arguments, and the text when `json`.
 */
export async function* restored(
  chunks: AsyncIterable<Chunk>,
  valueOf: ReadonlyMap<string, string>,
  { json, customTools }: { json: boolean; customTools: ReadonlySet<string> },
): AsyncIterable<Chunk> {
  // A custom tool takes free text, and its name comes with the first fragment only
  const freeText = new Set<string>();
  const swapped = (chunk: Said, text: string) => {
    const escaped =
      chunk.type === "toolCall" ? !freeText.has(chunk.id) : json && chunk.type === "text";
    return saying(
      chunk,
      text.replace(PLACEHOLDER, (placeholder) => {
        const value = valueOf.get(placeholder);
        if (value === undefined) return placeholder;
        return escaped ? JSON.stringify(value).slice(1, -1) : value;
      }),
    );
  };
  const held = new Map<string, Said>();

  for await (const chunk of chunks) {
    const lane = isSaid(chunk) ? laneOf(chunk) : undefined;
    // A block of text is over once anything else arrives, while the fragments of parallel tool
    // calls may interleave
    for (const [key, tail] of held) {
      if (key === lane || (chunk.type === "toolCall" && tail.type === "toolCall")) continue;
      held.delete(key);
      yield swapped(tail, textOf(tail));
    }
    if (!isSaid(chunk) || lane === undefined) {
      yield chunk;
      continue;
    }
    if (chunk.type === "toolCall" && chunk.name !== undefined && customTools.has(chunk.name)) {
      freeText.add(chunk.id);
    }
    const before = held.get(lane);
    held.delete(lane);
    const whole = (before === undefined ? "" : textOf(before)) + textOf(chunk);
    const ended = chunk.type === "toolCall" && chunk.ended === true;
    const at = ended ? whole.length : (UNFINISHED.exec(whole)?.index ?? whole.length);
    const opens = chunk.type === "toolCall" && (chunk.name !== undefined || ended);
    if (at > 0 || opens) yield swapped(chunk, whole.slice(0, at));
    if (at < whole.length) held.set(lane, rest(chunk, whole.slice(at)));
  }
  for (const tail of held.values()) yield swapped(tail, textOf(tail));
}
