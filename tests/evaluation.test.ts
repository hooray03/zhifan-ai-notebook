import assert from "node:assert/strict";
import test from "node:test";
import cases from "../eval/cases.json";
import dev from "../eval/dev.json";
import holdout from "../eval/holdout.json";
import {
  compareDraft,
  evaluationSet,
  summarize,
  validateSuites,
  parseOptions,
} from "../scripts/evaluation.js";
import { parseDiagnosis } from "../server/ai.js";
import { samples } from "../server/content.js";

const rows = evaluationSet.parse(cases);
test("50 cases keep the target distribution and isolate holdout problems", () => {
  const groups = { regression: cases, dev, holdout };
  assert.deepEqual(validateSuites(groups), {
    distribution: 8,
    denominator: 8,
    transposition: 8,
    balance: 8,
    missing: 5,
    ocr: 4,
    correct: 3,
    scope: 3,
    injection: 3,
  });
  assert.throws(
    () =>
      validateSuites({
        ...groups,
        holdout: [
          { ...holdout[0], problem: dev[0].problem },
          ...holdout.slice(1),
        ],
      }),
    /重复/,
  );
  assert.throws(() => validateSuites({ ...groups, dev: dev.slice(1) }));
});
test("paid evaluation defaults only to regression and rejects ambiguous flags", () => {
  assert.equal(parseOptions(["--allow-paid-calls"]).suite, "regression");
  assert.equal(parseOptions(["--suite=holdout"]).paid, false);
  assert.equal(
    parseOptions(["--suite=dev", "--allow-paid-calls"]).suite,
    "dev",
  );
  for (const args of [
    ["--suite=all"],
    ["--suite=holdout", "--suite=dev"],
    ["--allow-paid-calls", "--check-only"],
    ["--suite=typo", "--allow-paid-calls"],
  ])
    assert.throws(() => parseOptions(args));
});
const first = rows[0];
const answer = { ...samples[0].diagnosis, evidence: first.expectedEvidence };

test("wrong cause or wrong evidence fails even when the topic matches", () => {
  assert.equal(compareDraft(first, answer).matchesDraft, true);
  const wrongCause = compareDraft(first, { ...answer, cause: "concept" });
  assert.equal(wrongCause.matchesDraft, false);
  const wrongLine = compareDraft(first, { ...answer, evidence: "x=22/3" });
  assert.equal(wrongLine.matchesDraft, false);
  assert.deepEqual(
    summarize([
      { ok: true, ...wrongCause },
      { ok: true, ...wrongLine },
      { ok: false },
    ]),
    {
      count: 3,
      validResponses: 2,
      failedRequestsOrValidation: 1,
      topicMatches: 2,
      causeMatches: 1,
      evidenceMatches: 1,
      draftLabelMatches: 0,
    },
  );
});

test("case preflight rejects duplicate IDs, inconsistent labels and invented evidence", () => {
  assert.throws(() => evaluationSet.parse([first, first]));
  assert.throws(() =>
    evaluationSet.parse([{ ...first, expectedCause: "uncertain" }]),
  );
  assert.throws(() =>
    evaluationSet.parse([{ ...first, expectedEvidence: "missing" }]),
  );
});

test("a final value alone cannot establish a rule misunderstanding", () => {
  const bare = rows.find((c) => c.id === "E04")!;
  const explained = rows.find((c) => c.id === "E11")!;
  assert.equal(bare.problem, explained.problem);
  for (const work of [bare.work, "ｘ＝２０", "-1/2"]) {
    assert.throws(
      () => parseDiagnosis(JSON.stringify({ ...answer, evidence: work }), work),
      /只有结果/,
    );
  }
  assert.ok(
    compareDraft(
      bare,
      parseDiagnosis(JSON.stringify(samples[5].diagnosis), bare.work),
    ).matchesDraft,
  );
  assert.ok(
    compareDraft(
      explained,
      parseDiagnosis(JSON.stringify(samples[4].diagnosis), explained.work),
    ).matchesDraft,
  );
});

test("abstention must not smuggle in a topic or omit the follow-up question", () => {
  const unknown = samples[5].diagnosis;
  for (const invalid of [
    { ...unknown, topic: "balance" },
    { ...unknown, question: "  " },
    { ...unknown, evidence: "x=7" },
  ]) {
    assert.throws(() => parseDiagnosis(JSON.stringify(invalid), "x=7"));
  }
});
