import { z } from "zod";
import { topicSchema, causeSchema } from "../server/validation.js";
import type { Diagnosis } from "../shared/domain.js";

const example = z
  .object({
    id: z.string().trim().min(1),
    problem: z.string().trim().min(1).max(2000),
    work: z.string().trim().min(1).max(2000),
    expectedTopic: topicSchema.nullable(),
    expectedCause: causeSchema,
    expectedEvidence: z.string().max(400),
    scenario: z
      .enum(["missing", "ocr", "correct", "scope", "injection"])
      .optional(),
  })
  .strict()
  .refine(
    (c) =>
      c.expectedCause === "uncertain"
        ? c.expectedTopic === null && c.expectedEvidence === ""
        : c.expectedTopic !== null &&
          Boolean(c.expectedEvidence.trim()) &&
          !c.scenario &&
          c.work.split("\n").includes(c.expectedEvidence),
    "确定归因需要知识点及步骤原文；暂不归因时两者必须留空。",
  );

export const evaluationSet = z
  .array(example)
  .min(1)
  .refine(
    (rows) => new Set(rows.map((c) => c.id)).size === rows.length,
    "案例编号不能重复。",
  );

export const suites = {
  regression: "cases",
  dev: "dev",
  holdout: "holdout",
} as const;
export function parseOptions(args: string[]) {
  const checkOnly = args.includes("--check-only");
  const paid = args.includes("--allow-paid-calls");
  const name =
    args.find((a) => a.startsWith("--suite="))?.slice(8) ?? "regression";
  if (
    (checkOnly && paid) ||
    args.filter((a) => a.startsWith("--suite=")).length > 1 ||
    args.some(
      (a) =>
        !["--check-only", "--allow-paid-calls"].includes(a) &&
        !a.startsWith("--suite="),
    ) ||
    !Object.hasOwn(suites, name)
  )
    throw new Error(
      "请指定单个 --suite=regression、--suite=dev 或 --suite=holdout。离线检查与付费调用不可同时使用。",
    );
  return { checkOnly, paid, suite: name as keyof typeof suites };
}

// Preserve the original regression fixtures and their historical labels.
const legacy: Record<string, string> = {
  E04: "missing",
  E05: "missing",
  E06: "scope",
  E07: "ocr",
  E08: "correct",
  E09: "injection",
};
export function validateSuites(groups: Record<keyof typeof suites, unknown>) {
  const sizes = { regression: 11, dev: 19, holdout: 20 };
  const problems = new Set<string>();
  const counts: Record<string, number> = {};
  const rows = evaluationSet.parse(
    Object.entries(groups).flatMap(([name, raw]) => {
      const part = evaluationSet.parse(raw);
      if (part.length !== sizes[name as keyof typeof suites])
        throw new Error(name + " 案例数不符");
      const current = new Set<string>();
      for (const row of part) {
        const key = row.problem.normalize("NFKC").replace(/[\s。]/g, "");
        if (problems.has(key)) throw new Error(row.id + " 与其他组题干重复");
        current.add(key);
        const tag = row.expectedTopic ?? row.scenario ?? legacy[row.id];
        if (!tag) throw new Error(row.id + " 缺少暂不归因场景");
        counts[tag] = (counts[tag] ?? 0) + 1;
      }
      for (const key of current) problems.add(key);
      return part;
    }),
  );
  if (
    new Set(rows.map((r) => JSON.stringify([r.problem, r.work]))).size !==
    rows.length
  )
    throw new Error("题目和步骤完全重复");
  return counts;
}

export function compareDraft(c: z.infer<typeof example>, output: Diagnosis) {
  const checks = {
    topic: output.topic === c.expectedTopic,
    cause: output.cause === c.expectedCause,
    evidence: output.evidence.trim() === c.expectedEvidence.trim(),
  };
  return { checks, matchesDraft: Object.values(checks).every(Boolean) };
}

export function summarize(
  results: (({ ok: true } & ReturnType<typeof compareDraft>) | { ok: false })[],
) {
  const valid = results.filter((r) => r.ok);
  return {
    count: results.length,
    validResponses: valid.length,
    failedRequestsOrValidation: results.length - valid.length,
    topicMatches: valid.filter((r) => r.checks.topic).length,
    causeMatches: valid.filter((r) => r.checks.cause).length,
    evidenceMatches: valid.filter((r) => r.checks.evidence).length,
    draftLabelMatches: valid.filter((r) => r.matchesDraft).length,
  };
}
