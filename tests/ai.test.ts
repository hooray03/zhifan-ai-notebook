import test from "node:test";
import assert from "node:assert/strict";
import { createAnalyzer, parseDiagnosis, SYSTEM_PROMPT } from "../server/ai.js";
import { samples } from "../server/content.js";
import { causeSchema, topicSchema } from "../server/validation.js";
import dev from "../eval/dev.json";

test("prompt exposes separate schema enums and does not copy development cases", () => {
  for (const schema of [topicSchema, causeSchema])
    assert.ok(SYSTEM_PROMPT.includes(JSON.stringify(schema.options)));
  for (const row of dev) assert.ok(!SYSTEM_PROMPT.includes(row.problem));
});

test("development fixtures: a final line can be evidence only with preceding work", () => {
  for (const row of dev.filter((r) =>
    ["D06", "D09", "D11", "D13"].includes(r.id),
  )) {
    const draft = {
      ...samples[0].diagnosis,
      topic: row.expectedTopic,
      cause: row.expectedCause,
      evidence: row.expectedEvidence,
    };
    assert.equal(
      parseDiagnosis(JSON.stringify(draft), row.work).cause,
      "arithmetic",
    );
    assert.throws(
      () =>
        parseDiagnosis(
          JSON.stringify({ ...draft, evidence: draft.evidence.slice(1) }),
          row.work,
        ),
      /步骤证据/,
    );
    if (row.id === "D11" || row.id === "D13")
      assert.throws(
        () => parseDiagnosis(JSON.stringify(draft), draft.evidence),
        /只有结果/,
      );
  }
});

test("schema and verbatim evidence guard model output", () => {
  const sample = samples[0];
  assert.equal(
    parseDiagnosis(JSON.stringify(sample.diagnosis), sample.work).topic,
    "transposition",
  );
  assert.throws(() =>
    parseDiagnosis(
      JSON.stringify({ ...sample.diagnosis, evidence: "invented step" }),
      sample.work,
    ),
  );
  assert.throws(() =>
    parseDiagnosis(
      JSON.stringify({ ...sample.diagnosis, topic: "calculus" }),
      sample.work,
    ),
  );
  assert.throws(() => parseDiagnosis("not json", sample.work));
  assert.throws(() =>
    parseDiagnosis(
      JSON.stringify({ ...sample.diagnosis, evidence: "" }),
      sample.work,
    ),
  );
  assert.equal(
    parseDiagnosis(JSON.stringify(samples[5].diagnosis), samples[5].work).cause,
    "uncertain",
  );
});
test("no key means no model call, not a fabricated successful response", async () => {
  let called = false;
  const analyzer = createAnalyzer({}, async () => {
    called = true;
    return new Response();
  });
  assert.equal(analyzer.enabled, false);
  await assert.rejects(analyzer.analyze("question", "steps"), /密钥/);
  assert.equal(called, false);
});
test("provider adapter sends structured prompt and checks stop reason", async () => {
  let calls = 0;
  const analyzer = createAnalyzer(
    { DEEPSEEK_API_KEY: "test-only-placeholder" },
    async (url, init) => {
      assert.equal(url, "https://api.deepseek.com/chat/completions");
      const request = JSON.parse(init!.body as string);
      assert.equal(request.messages[0].content, SYSTEM_PROMPT);
      assert.equal(request.response_format.type, "json_object");
      assert.deepEqual(JSON.parse(request.messages[1].content), {
        problem: samples[0].problem,
        studentWork: samples[0].work,
      });
      calls++;
      return Response.json({
        choices: [
          {
            finish_reason: calls === 1 ? "stop" : "length",
            message: { content: JSON.stringify(samples[0].diagnosis) },
          },
        ],
      });
    },
  );
  assert.equal(
    (await analyzer.analyze(samples[0].problem, samples[0].work)).topic,
    "transposition",
  );
  await assert.rejects(
    analyzer.analyze(samples[0].problem, samples[0].work),
    /不完整/,
  );
});
test("provider failure is explicit and does not leak response body", async () => {
  const analyzer = createAnalyzer(
    { DEEPSEEK_API_KEY: "test-only-placeholder" },
    async () => new Response("private upstream info", { status: 429 }),
  );
  await assert.rejects(analyzer.analyze("q", "w"), /限流/);
});
