import { parseArgs } from "node:util";
import { candidateInput, questions, snapshot } from "./cases.mjs";
import { recording, replay } from "./replay.mjs";
import { report } from "./report.mjs";

const { values } = parseArgs({ options: {
  book: { type: "string" }, lab: { type: "boolean" }, inputs: { type: "string" },
  scores: { type: "string" },
} });
const data = await snapshot(values.book);
if (values.inputs !== undefined) {
  if (values.lab || values.scores || !["development", "reader"].includes(values.inputs)) {
    throw new Error("Use --inputs development or --inputs reader alone.");
  }
  const groups = await questions();
  for (const row of groups[values.inputs]) {
    const { digest, input } = candidateInput(data.store, row);
    console.log(JSON.stringify({ digest, input }));
  }
} else {
  const record = recording(data.store, await replay(data, undefined, values.scores));
  console.log(values.lab ? JSON.stringify(record) : report(record));
}
