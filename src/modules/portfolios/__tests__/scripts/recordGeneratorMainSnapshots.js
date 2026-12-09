#!/usr/bin/env node
/* eslint-disable no-console */
const fs = require("fs");
const path = require("path");
const mainBaseline = require("../../agentPortfolioGenerator.mainBaseline");
const {
  SNAPSHOT_PROMPTS,
  SNAPSHOT_CONTEXTS,
  promptKey,
  draftSnapshotShape,
} = require("../generatorSnapshotMatrix");

const outPath = path.join(
  __dirname,
  "../fixtures/agentPortfolioGenerator.mainSnapshots.json"
);

const snapshots = {
  baselineRef: "7a2a922",
  recordedAt: new Date().toISOString(),
  entries: {},
};

for (const prompt of SNAPSHOT_PROMPTS) {
  const key = promptKey(prompt);
  snapshots.entries[key] = { prompt, contexts: {} };
  for (const [contextName, profile] of Object.entries(SNAPSHOT_CONTEXTS)) {
    const userContext = mainBaseline.buildUserContext(profile);
    const draft = mainBaseline.buildFallbackDraft(prompt, userContext, {});
    snapshots.entries[key].contexts[contextName] = draftSnapshotShape(draft);
  }
}

fs.writeFileSync(outPath, `${JSON.stringify(snapshots, null, 2)}\n`);
console.log(`Wrote ${outPath} (${SNAPSHOT_PROMPTS.length} prompts)`);