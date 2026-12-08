import { describe, expect, test } from "bun:test";
import {
  Forbidden,
  LimitReached,
  model,
  Overloaded,
  Unsupported,
  UpstreamFailed,
  type Chunk,
  type Prompt,
} from "@mottyjs/core";
import { fake, on, run } from "@mottyjs/test";
import { jev } from "../src/models";
import privacy from "../src/motty";
import { chunked } from "../src/redact/chunks";
import { matched } from "../src/redact/patterns";

const gemma = model("google/gemma-4-26b-a4b-it");
const sonnet = model("anthropic/claude-sonnet-5-5");

const flagged = { privateData: 0.9 };
const clean = { privateData: 0.02 };

// What a detector names in the chunk it is sent, so a test does not hang on the order of calls
const naming = (...names: string[]) => (prompt: Prompt) => ({
  found: names
    .filter((name) => prompt.messages.at(-1)?.text?.includes(name))
    .map((text) => ({ kind: "person", text })),
});

// At least 20,000 characters, which fill a chunk of a short request
const page = (line: string) =>
  Array.from({ length: Math.ceil(20_000 / (line.length + 1)) }, () => `${line}\n`).join("");

async function said(chunks: AsyncIterable<Chunk>) {
  let text = "";
  let reasoning = "";
  let input = "";
  for await (const chunk of chunks) {
    if (chunk.type === "text") text += chunk.text;
    if (chunk.type === "reasoning") reasoning += chunk.text;
    if (chunk.type === "toolCall") input += chunk.arguments;
  }
  return { text, reasoning, input };
}

describe("what the answering model reads", () => {
  test("private data in every part of the request reaches it only as placeholders", async () => {
    const models = fake(
      on(jev, flagged),
      on(gemma, {
        found: [
          { kind: "person", text: "Jane Doe" },
          { kind: "address", text: "12 Elm Street, Springfield" },
          { kind: "person", text: "Someone Not In The Text" },
        ],
      }),
      on(sonnet, "Done."),
    );

    await run(
      privacy,
      {
        messages: [
          { role: "system", text: "The user is Jane Doe, jane@acme.example." },
          { role: "user", name: "jane", text: "Send my card 4111 1111 1111 1111 to my bank." },
          {
            role: "assistant",
            parts: [
              { type: "reasoning", text: "Jane Doe wants her card sent." },
              {
                type: "toolCall",
                id: "c1",
                name: "send",
                input: { to: "jane@acme.example", iban: "DE89 3704 0044 0532 0130 00" },
              },
            ],
          },
          {
            role: "tool",
            parts: [{ type: "toolResult", id: "c1", text: "Delivered to 12 Elm Street, Springfield" }],
          },
          { role: "user", text: "Call me on +44 20 7946 0958 if it fails, Jane Doe." },
        ],
        options: { user: "jane@acme.example", metadata: { email: "jane@acme.example" } },
      },
      { models: [models] },
    );

    const [sent] = models.sent(sonnet);
    const wire = JSON.stringify(sent);
    for (const value of [
      "Jane",
      "jane@acme.example",
      "4111 1111 1111 1111",
      "DE89 3704 0044 0532 0130 00",
      "12 Elm Street",
      "+44 20 7946 0958",
    ]) {
      expect(wire).not.toContain(value);
    }
    expect(sent?.messages.map((message) => message.text ?? message.parts)).toEqual([
      expect.stringContaining("placeholders in square brackets"),
      "The user is [PERSON_1], [EMAIL_1].",
      "Send my card [CARD_1] to my bank.",
      [
        {
          type: "toolCall",
          id: "c1",
          name: "send",
          input: { to: "[EMAIL_1]", iban: "[IBAN_1]" },
        },
      ],
      [{ type: "toolResult", id: "c1", text: "Delivered to [ADDRESS_1]" }],
      "Call me on [PHONE_1] if it fails, [PERSON_1].",
    ]);
  });

  test("a value inside a longer one is replaced only where it stands alone", async () => {
    const models = fake(
      on(jev, flagged),
      on(gemma, {
        found: [
          { kind: "person", text: "Jane" },
          { kind: "person", text: "Doe" },
        ],
      }),
      on(sonnet, "Done."),
    );

    await run(
      privacy,
      { text: "Write to Jane.Doe@acme.example, Doe signs as Jane. Jane Austen is not Janet." },
      { models: [models] },
    );

    expect(models.sent(sonnet)[0]?.messages.at(-1)?.text).toBe(
      "Write to [EMAIL_1], [PERSON_1] signs as [PERSON_2]. [PERSON_2] Austen is not Janet.",
    );
  });

  test("a value with no space around it is replaced all the same", async () => {
    const models = fake(
      on(jev, flagged),
      on(gemma, { found: [{ kind: "person", text: "王小明" }] }),
      on(sonnet, "Done."),
    );

    await run(
      privacy,
      { text: "我叫王小明今天邮箱是jane@acme.example请联系, key AKIAIOSFODNN7EXAMPLEXYZ" },
      { models: [models] },
    );

    expect(models.sent(sonnet)[0]?.messages.at(-1)?.text).toBe(
      "我叫[PERSON_1]今天邮箱是[EMAIL_1]请联系, key [SECRET_1]XYZ",
    );
  });

  test("a placeholder the caller wrote keeps its meaning", async () => {
    const models = fake(on(jev, clean), on(sonnet, "[EMAIL_1] is a template and [EMAIL_2] is yours."));

    const { answer } = await run(
      privacy,
      { text: "Fill [EMAIL_1] in the template with jane@acme.example." },
      { models: [models] },
    );

    expect(models.sent(sonnet)[0]?.messages.at(-1)?.text).toBe(
      "Fill [EMAIL_1] in the template with [EMAIL_2].",
    );
    expect(await answer.text()).toBe("[EMAIL_1] is a template and jane@acme.example is yours.");
  });

  test("a request Jev finds nothing private in goes on as it came, with no note and no detector", async () => {
    const models = fake(on(jev, clean), on(sonnet, "Paris."));

    const { answer } = await run(privacy, { text: "What is the capital of France?" }, { models: [models] });

    expect(models.sent(jev)).toMatchObject([{ state: "What is the capital of France?" }]);
    expect(models.sent(gemma)).toHaveLength(0);
    expect(models.sent(sonnet)[0]?.messages).toEqual([
      { role: "user", text: "What is the capital of France?" },
    ]);
    expect(await answer.text()).toBe("Paris.");
  });

  test("a request with no text asks neither Jev nor the detector", async () => {
    const models = fake(on(sonnet, "Ask me something."));

    const { answer } = await run(privacy, { text: "  " }, { models: [models] });

    expect(models.sent(jev)).toHaveLength(0);
    expect(models.sent(gemma)).toHaveLength(0);
    expect(await answer.text()).toBe("Ask me something.");
  });

  test("only the chunks Jev flags reach the detector, and what it names is hidden everywhere", async () => {
    const text = [
      page("Plain line one."),
      page("Jane Doe wrote line two."),
      page("Plain line three, by mail to bob@acme.example."),
    ].join("");
    const chunks = chunked([text]);
    const flaggedAt = chunks.findIndex((chunk) => chunk.includes("Jane Doe"));
    expect(chunks.findLastIndex((chunk) => chunk.includes("Jane Doe"))).toBeGreaterThan(flaggedAt);
    expect(chunks.findIndex((chunk) => chunk.includes("bob@"))).toBeGreaterThan(flaggedAt);
    const models = fake(
      ...chunks.map((_, at) => on(jev, at === flaggedAt ? flagged : clean)),
      on(gemma, naming("Jane Doe")),
      on(sonnet, "Done."),
    );

    await run(privacy, { text }, { models: [models] });

    expect(models.sent(jev)).toMatchObject(chunks.map((state) => ({ state })));
    expect(models.sent(gemma).map((sent) => sent.messages.at(-1)?.text)).toEqual([chunks[flaggedAt]]);
    const cleaned = models.sent(sonnet)[0]?.messages.at(-1)?.text;
    expect(cleaned).not.toContain("Jane Doe");
    expect(cleaned).toContain("[PERSON_1] wrote line two.");
    expect(cleaned).toContain("by mail to [EMAIL_1].");
  });

  test.each([
    ["at the threshold goes to the detector", 0.5, 1],
    ["just under the threshold skips the detector", 0.49, 0],
  ])("a chunk Jev scores %s", async (_, score, calls) => {
    const models = fake(
      on(jev, { privateData: score }),
      on(gemma, { found: [] }),
      on(sonnet, "Done."),
    );

    await run(
      privacy,
      { text: "Ask Jane." },
      { models: [models], settings: { screen: { privateProbability: 0.5 } } },
    );

    expect(models.sent(gemma)).toHaveLength(calls);
  });

  // Each first chunk runs out of its 5,000 tokens inside the value, and is cut at a space in it
  test.each([
    ["spaced English", `${"abcd ".repeat(3_998)}ab `, "Jane Doe", " signed.\n", " Jane "],
    ["unspaced Chinese", "字".repeat(4_998), "12 Elm Street", "。\n", "12 Elm "],
  ])("a value cut by a chunk boundary in %s is found whole", async (_, before, value, after, cut) => {
    const text = `${before}${value}${after}${page("Nothing else here.")}`;
    expect(chunked([text])[0]).toEndWith(cut);
    const models = fake(on(jev, flagged), on(gemma, naming(value)), on(sonnet, "Done."));

    await run(privacy, { text }, { models: [models] });

    const cleaned = models.sent(sonnet)[0]?.messages.at(-1)?.text;
    expect(cleaned).toContain(`${before}[PERSON_1]${after}`);
    expect(cleaned).not.toContain(value);
  });

  test("about a million tokens is checked within the host's calls", async () => {
    const pages = Array.from({ length: 200 }, (_, at) =>
      page(`Page ${at} holds a long, plain report, line by line.`),
    );
    pages[100] = page("Here Jane Doe signs.");
    const text = pages.join("");
    expect(text.length).toBeGreaterThanOrEqual(4_000_000);
    const flaggedAt = chunked([text]).findIndex((chunk) => chunk.includes("Jane Doe"));
    const models = fake(
      ...Array.from({ length: flaggedAt }, () => on(jev, clean)),
      on(jev, flagged),
      on(jev, clean),
      on(gemma, naming("Jane Doe")),
      on(sonnet, "Done."),
    );

    await run(privacy, { text }, { models: [models], limits: { calls: 50 } });

    expect(models.sent(gemma)).toHaveLength(1);
    expect(models.sent(sonnet)[0]?.messages.at(-1)?.text).not.toContain("Jane Doe");
  });

  test("the detector and the answering model are settings", async () => {
    const oss = model("openai/gpt-oss-120b");
    const luna = model("openai/gpt-6-luna");
    const models = fake(on(jev, flagged), on(oss, { found: [] }), on(luna, "Hello."));

    const { answer } = await run(
      privacy,
      { text: "Hi" },
      {
        models: [models],
        settings: { models: { detector: "openai/gpt-oss-120b", answerer: "openai/gpt-6-luna" } },
      },
    );

    expect(models.sent(oss)).toHaveLength(1);
    expect(await answer.text()).toBe("Hello.");
  });
});

describe("refusing rather than sending what was not checked", () => {
  const privateText = "My name is Jane Doe.";

  test.each([
    ["Jev fails", [on(jev, new Overloaded("busy"))]],
    ["the detector fails", [on(jev, flagged), on(gemma, new Forbidden("no access"))]],
    ["the detector answers in prose", [on(jev, flagged), on(gemma, "Jane Doe is a name.")]],
    ["the detector answers in another shape", [on(jev, flagged), on(gemma, { names: ["Jane Doe"] })]],
  ])("a request where %s is refused", async (_, scripts) => {
    const models = fake(...scripts, on(sonnet, "Done."));
    const reports: unknown[] = [];

    const asked = run(
      privacy,
      { text: privateText },
      { models: [models], report: (report) => reports.push(report) },
    );

    await expect(asked).rejects.toThrow(UpstreamFailed);
    expect(models.sent(sonnet)).toHaveLength(0);
    expect(reports).toHaveLength(1);
    expect(JSON.stringify(reports)).not.toContain("Jane");
  });

  test("a detector that stays silent refuses the request", async () => {
    const models = fake(
      on(jev, flagged),
      on(gemma, () => new Promise<never>(() => {})),
      on(sonnet, "Done."),
    );

    const asked = run(
      privacy,
      { text: privateText },
      { models: [models], settings: { models: { silent: 20 } } },
    );

    await expect(asked).rejects.toThrow(UpstreamFailed);
    expect(models.sent(sonnet)).toHaveLength(0);
  });

  test("a request too long to check when Jev flags it all is refused before the detector", async () => {
    const text = Array.from({ length: 200 }, () => page("Jane Doe wrote this line.")).join("");
    const models = fake(on(jev, flagged), on(gemma, naming("Jane Doe")), on(sonnet, "Done."));
    const reports: unknown[] = [];

    const asked = run(
      privacy,
      { text },
      { models: [models], report: (report) => reports.push(report) },
    );

    await expect(asked).rejects.toThrow(LimitReached);
    expect(models.sent(jev).length).toBeGreaterThan(24);
    expect(models.sent(gemma)).toHaveLength(0);
    expect(models.sent(sonnet)).toHaveLength(0);
    expect(JSON.stringify(reports)).not.toContain("Jane");
  });

  test.each([
    ["an image", { type: "image", url: "https://acme.example/passport.png" }],
    ["a file", { type: "file", data: "SmFuZQ==", mediaType: "text/plain" }],
    ["a provider's own block", { type: "provider", provider: { anthropic: { type: "document" } } }],
  ] as const)("a request with %s is refused before any model is called", async (_, part) => {
    const models = fake(on(jev, flagged), on(gemma, { found: [] }), on(sonnet, "Done."));

    const asked = run(
      privacy,
      { messages: [{ role: "user", parts: [{ type: "text", text: "Read this" }, part] }] },
      { models: [models] },
    );

    await expect(asked).rejects.toThrow(Unsupported);
    expect(models.sent(jev)).toHaveLength(0);
    expect(models.sent(gemma)).toHaveLength(0);
    expect(models.sent(sonnet)).toHaveLength(0);
  });
});

describe("the answer", () => {
  const reply = "Mail [EMAIL_1] today.";

  test("a placeholder split anywhere between two chunks comes back as the value", async () => {
    for (let at = 0; at <= reply.length; at++) {
      const models = fake(
        on(jev, clean),
        on(sonnet, [
          { type: "reasoning", text: reply.slice(0, at) },
          { type: "reasoning", text: reply.slice(at) },
          { type: "text", text: reply.slice(0, at), block: 1 },
          { type: "text", text: reply.slice(at), block: 1 },
        ]),
      );

      const { answer } = await run(
        privacy,
        { text: "Who is jane@acme.example?" },
        { models: [models] },
      );

      expect(await said(answer.chunks())).toEqual({
        text: "Mail jane@acme.example today.",
        reasoning: "Mail jane@acme.example today.",
        input: "",
      });
    }
  });

  test("tool arguments get the value back escaped for JSON, even split between fragments", async () => {
    const address = '12 "Elm" Street\nSpringfield';
    const args = '{"to":"[ADDRESS_1]","note":"[PERSON_7]"}';
    for (let at = 0; at <= args.length; at++) {
      const models = fake(
        on(jev, flagged),
        on(gemma, { found: [{ kind: "address", text: address }] }),
        on(sonnet, [
          { type: "toolCall", id: "c1", name: "post", arguments: args.slice(0, at) },
          { type: "toolCall", id: "c1", arguments: args.slice(at) },
          { type: "finish", reason: "toolCalls" },
        ]),
      );

      const { answer } = await run(
        privacy,
        { text: `Post it to ${address}` },
        { models: [models] },
      );

      expect(JSON.parse((await said(answer.chunks())).input)).toEqual({
        to: address,
        note: "[PERSON_7]",
      });
      expect(await answer.finish()).toBe("toolCalls");
    }
  });

  test("a custom tool's free text gets the value back as it is", async () => {
    const address = '12 "Elm" Street\nSpringfield';
    const models = fake(
      on(jev, flagged),
      on(gemma, { found: [{ kind: "address", text: address }] }),
      on(sonnet, [
        { type: "toolCall", id: "c1", name: "note", arguments: "Visit [ADDRESS_1]" },
        { type: "finish", reason: "toolCalls" },
      ]),
    );

    const { answer } = await run(
      privacy,
      { text: `Note down ${address}`, tools: [{ type: "custom", name: "note" }] },
      { models: [models] },
    );

    expect((await said(answer.chunks())).input).toBe(`Visit ${address}`);
  });

  test("an answer in JSON gets the value back escaped", async () => {
    const models = fake(
      on(jev, flagged),
      on(gemma, { found: [{ kind: "address", text: '12 "Elm" Street' }] }),
      on(sonnet, '{"address":"[ADDRESS_1]"}'),
    );

    const { answer } = await run(
      privacy,
      { text: 'Where is 12 "Elm" Street?', output: { schema: { type: "object" } } },
      { models: [models] },
    );

    expect(await answer.json()).toEqual({ address: '12 "Elm" Street' });
  });
});

describe("patterns", () => {
  test.each([
    ["EMAIL", "jane.doe+bills@mail.acme.co.uk"],
    ["CARD", "4111-1111-1111-1111"],
    ["CARD", "378282246310005"],
    ["IBAN", "GB82WEST12345698765432"],
    ["IBAN", "DE89 3704 0044 0532 0130 00"],
    ["PHONE", "+1 (415) 555-0132"],
    ["PHONE", "(415) 555-0132"],
    ["IP", "192.168.10.24"],
    ["IP", "2001:db8::8a2e:370:7334"],
    ["IP", "fe80::1"],
    ["SECRET", "ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789"],
    ["SECRET", "sk-proj-Ab3dEf6hIj9kLm2nOp5qRs8tUv"],
    ["SECRET", "sk-ant-api03-Ab3dEf6hIj9kLm2nOp5qRs8tUv"],
    ["SECRET", "AKIAIOSFODNN7EXAMPLE"],
    ["SECRET", "xoxb-1234567890-1234567890123-AbCdEfGhIj"],
    ["SECRET", "sk_live_51HxAbCdEfGhIjKlMn"],
    ["SECRET", "AIzaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q"],
    [
      "SECRET",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    ],
    ["SECRET", "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----"],
  ] as const)("finds %s in %s", (kind, value) => {
    expect(matched([`Here: ${value}, done.`])).toContainEqual({ kind, value });
  });

  test.each([
    ["a number that fails the Luhn check", "4111 1111 1111 1112"],
    ["an IBAN that fails its check", "GB82WEST12345698765433"],
    ["a version number", "v1.2.3"],
    ["a time", "12:30:45"],
    ["a path in code", "std::vector"],
    ["an order number", "order 12345"],
  ])("finds nothing in %s", (_, text) => {
    expect(matched([text])).toEqual([]);
  });
});
