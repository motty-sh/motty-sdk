import { type Addressed, model, type Model, type NamedModel } from "@mottyjs/core";
import { familyOf } from "../../models";

// An agent run under the motty's own name asked for no model, so its family's lead model answers
export function modelFor(lead: NamedModel, asked: Addressed): Model {
  return asked.self ? lead : model(`${familyOf(lead.name)}/${asked.model}`);
}
