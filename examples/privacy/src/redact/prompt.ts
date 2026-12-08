import { Unsupported, type Message, type Part, type Prompt, type ReadonlyJson } from "@mottyjs/core";

type Rewrite = (text: string) => string;

type Content = { text: string } | { parts: Part[] };

const UNCHECKED =
  "This model reads text only, so it cannot check images, files, audio or a provider's own blocks for private data. Send them as text, or leave them out.";

const cached = ({ cache }: { cache?: Message["cache"] }) => (cache === undefined ? {} : { cache });

function isList(value: ReadonlyJson): value is readonly ReadonlyJson[] {
  return Array.isArray(value);
}

function inJson(value: ReadonlyJson, rewrite: Rewrite): ReadonlyJson {
  if (typeof value === "string") return rewrite(value);
  if (isList(value)) return value.map((item) => inJson(item, rewrite));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [rewrite(key), inJson(item, rewrite)]),
  );
}

function contentOf(content: { text?: string; parts?: readonly Part[] }, rewrite: Rewrite): Content {
  return content.parts === undefined
    ? { text: rewrite(content.text ?? "") }
    : { parts: content.parts.flatMap((part) => partOf(part, rewrite)) };
}

// Built field by field: a provider's own data on a part is nothing this motty can read, so none goes on
function partOf(part: Part, rewrite: Rewrite): Part[] {
  switch (part.type) {
    case "text":
    case "refusal":
      return [{ type: part.type, text: rewrite(part.text), ...cached(part) }];
    case "citation":
      return [
        {
          type: "citation",
          ...(part.title === undefined ? {} : { title: rewrite(part.title) }),
          ...(part.url === undefined ? {} : { url: rewrite(part.url) }),
          ...(part.text === undefined ? {} : { text: rewrite(part.text) }),
        },
      ];
    // A signature binds the text the model wrote, so redacted reasoning could not go back signed
    case "reasoning":
      return [];
    case "toolCall":
      return [
        {
          type: "toolCall",
          id: part.id,
          name: part.name,
          ...(part.hosted === undefined ? {} : { hosted: part.hosted }),
          ...(part.raw === undefined
            ? { input: inJson(part.input, rewrite) }
            : { raw: rewrite(part.raw) }),
          ...cached(part),
        },
      ];
    case "toolResult":
      return [
        {
          type: "toolResult",
          id: part.id,
          ...(part.failed === undefined ? {} : { failed: part.failed }),
          ...(part.hosted === undefined ? {} : { hosted: part.hosted }),
          ...contentOf(part, rewrite),
          ...cached(part),
        },
      ];
    default:
      throw new Unsupported(UNCHECKED);
  }
}

/**
 * The prompt with every text a model would read passed through `rewrite`. Left out: a message's
 * name, earlier reasoning, a provider's own data on a part, and the options that name the end user
 * or carry text to the provider. Throws `Unsupported` for media and a provider's own parts.
 */
export function rewritten(prompt: Prompt, rewrite: Rewrite): Prompt {
  const { user, safetyIdentifier, metadata, prediction, ...options } = prompt.options ?? {};
  return {
    ...prompt,
    messages: prompt.messages.map((message) => ({
      role: message.role,
      ...cached(message),
      ...contentOf(message, rewrite),
    })),
    options,
  };
}

export function textsOf(prompt: Prompt): string[] {
  const texts: string[] = [];
  rewritten(prompt, (text) => {
    texts.push(text);
    return text;
  });
  return texts;
}
