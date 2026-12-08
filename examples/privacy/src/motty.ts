import { answer, model, motty, type Prompt } from "@mottyjs/core";
import { detected } from "./redact/detector";
import { matched } from "./redact/patterns";
import { NOTE, placeholders } from "./redact/placeholders";
import { rewritten, textsOf } from "./redact/prompt";
import { restored } from "./restore";
import { tuning } from "./settings";

const noted = (prompt: Prompt): Prompt => ({
  ...prompt,
  messages: [{ role: "system", text: NOTE }, ...prompt.messages],
});

export default motty({ name: "privacy" })
  .use(tuning)
  .handle(async ({ prompt, settings }) => {
    const texts = textsOf(prompt);
    const exact = matched(texts);
    const words = await detected(texts, settings);
    const { redact, valueOf } = placeholders(texts, { exact, words });
    const cleaned = rewritten(prompt, redact);
    const reply = await model(settings.models.answerer).complete(
      valueOf.size === 0 ? cleaned : noted(cleaned),
    );
    const customTools = new Set(
      prompt.tools?.flatMap((tool) => (tool.type === "custom" ? [tool.name] : [])),
    );
    const json = prompt.output !== undefined;
    return answer(restored(reply.chunks(), valueOf, { json, customTools }), reply);
  });
