import { model } from "@mottyjs/core";
import { decision } from "@mottyjs/decision";

// Called at TypeSafe, where it reads every chunk of the request before anything is redacted
export const jev = decision("typesafe/jev-latest");

// Served on Cloudflare Workers AI, whose gateway on the Hub keeps no request bodies
export const detectors = [
  "google/gemma-4-26b-a4b-it",
  "qwen/qwen3.8-27b",
  "zai-org/glm-4.7-flash",
  "meta/llama-4-scout-17b-16e-instruct",
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
] as const;

export const answerers = [
  "anthropic/claude-sonnet-5-5",
  "anthropic/claude-haiku-5-5",
  "anthropic/claude-opus-5-5",
  "anthropic/claude-fable-5-2",
  "openai/gpt-6-luna",
  "openai/gpt-6.1-sol",
  "openai/gpt-6.1-terra",
  "openai/gpt-6.2-sol",
  "openai/gpt-6.2-astra",
] as const;

// Made at load, so the motty declares each model its settings may choose
for (const id of [...detectors, ...answerers]) model(id);
