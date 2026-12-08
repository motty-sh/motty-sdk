export type Kind =
  | "EMAIL"
  | "PHONE"
  | "CARD"
  | "IBAN"
  | "IP"
  | "SECRET"
  | "PERSON"
  | "ADDRESS"
  | "ID";

export type Found = { kind: Kind; value: string };

export const PLACEHOLDER = /\[[A-Z]+_\d+\]/g;

const escaped = (value: string) => value.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

/**
 * `exact` values were found where they stand, by pattern, and are replaced wherever they occur.
 * `words` were named by a model, so a Latin letter or digit beside one means another word.
 * The map is held only by the closure of one request: never stored, logged or put in an error.
 */
export function placeholders(
  texts: readonly string[],
  { exact, words }: { exact: readonly Found[]; words: readonly Found[] },
) {
  const kindOf = new Map<string, Kind>();
  const wordy = new Set<string>();
  for (const { kind, value } of exact) {
    if (!kindOf.has(value)) kindOf.set(value, kind);
  }
  for (const { kind, value } of words) {
    if (kindOf.has(value)) continue;
    kindOf.set(value, kind);
    wordy.add(value);
  }
  // A placeholder the caller already wrote keeps its own meaning
  const taken = new Set(texts.flatMap((text) => text.match(PLACEHOLDER) ?? []));
  const counts = new Map<Kind, number>();
  const placeholderOf = new Map<string, string>();
  const valueOf = new Map<string, string>();

  function assigned(value: string): string {
    const kind = kindOf.get(value);
    if (kind === undefined) throw new Error("A value was replaced that no detector found");
    let count = counts.get(kind) ?? 0;
    let placeholder: string;
    do placeholder = `[${kind}_${++count}]`;
    while (taken.has(placeholder));
    counts.set(kind, count);
    placeholderOf.set(value, placeholder);
    valueOf.set(placeholder, value);
    return placeholder;
  }

  // One pass, longest value first, so a value inside another is replaced only where it stands alone
  const values = [...kindOf.keys()]
    .sort((a, b) => b.length - a.length)
    .map((value) =>
      wordy.has(value) ? `(?<![A-Za-z0-9])${escaped(value)}(?![A-Za-z0-9])` : escaped(value),
    );
  const anyValue = values.length === 0 ? undefined : new RegExp(values.join("|"), "g");

  const redact = (text: string) =>
    anyValue === undefined
      ? text
      : text.replace(anyValue, (value) => placeholderOf.get(value) ?? assigned(value));

  const restorable: ReadonlyMap<string, string> = valueOf;
  return { redact, valueOf: restorable };
}

export const NOTE =
  "Some values in this conversation are hidden behind placeholders in square brackets, such as [PERSON_1] or [EMAIL_2]. Write a placeholder exactly as it is wherever you mean its value, in text and in tool arguments, and never guess the value behind it.";
