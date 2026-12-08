import { settings, type Settings } from "@mottyjs/settings";
import { z } from "zod";
import { answerers, detectors } from "./models";

export const tuning = settings({
  models: z.object({
    detector: z.enum(detectors).default("google/gemma-4-26b-a4b-it"),
    answerer: z.enum(answerers).default("anthropic/claude-sonnet-5-5"),
    // In milliseconds. A detector silent this long fails the request, which is then refused
    silent: z.number().int().min(1).default(30_000),
  }),
  screen: z.object({
    // Jev's probability of private data at which a chunk goes to the detector. Low, since a chunk
    // flagged wrongly costs one detector call, and a chunk missed sends its names on
    privateProbability: z.number().min(0).max(1).default(0.1),
  }),
});

export type Tuning = Settings<typeof tuning>;
