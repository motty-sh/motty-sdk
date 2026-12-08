import { serve } from "@mottyjs/serve";
import { anthropic } from "@mottyjs/adapters/anthropic";
import { local } from "@mottyjs/adapters/local";
import { openai } from "@mottyjs/adapters/openai";
import { typesafe } from "@mottyjs/adapters/typesafe";
import type { ModelAdapter } from "@mottyjs/core/host";
import { detectors } from "./models";
import privacy from "./motty";
import { CALLS } from "./redact/chunks";

// Workers AI names a model as the Hub does, after a "@cf/" of its own
function workersAi(account: string | undefined, key: string | undefined): ModelAdapter {
  if (!account || !key) {
    throw new Error("Workers AI needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_KEY to detect private data");
  }
  const { call } = local({
    address: `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1`,
    key,
    prefix: "cf",
  });
  const served = new Set<string>(detectors);
  return {
    serves: (name) => served.has(name),
    ...(call && { call: (name, prompt, signal) => call(`cf/@cf/${name}`, prompt, signal) }),
  };
}

// Your own keys pay for every call, so it listens on this machine alone
export default {
  ...serve(privacy, ({ OPENAI_KEY, ANTHROPIC_KEY, TYPESAFE_KEY, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_KEY }) => ({
    // First, since the first adapter that serves a name takes it: openai/gpt-oss-* must never
    // reach OpenAI with the text unredacted
    models: [
      workersAi(CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_KEY),
      openai({ key: OPENAI_KEY }),
      anthropic({ key: ANTHROPIC_KEY }),
      // A chunk is up to 28,000 tokens, slower to judge than the short text the 2 s default is for
      typesafe({ key: TYPESAFE_KEY, timeout: 60_000 }),
    ],
    // The Hub's limits
    limits: { duration: 600_000, calls: CALLS },
    report: ({ settings, ...record }) => console.log(JSON.stringify(record)),
  })),
  hostname: "127.0.0.1",
};
