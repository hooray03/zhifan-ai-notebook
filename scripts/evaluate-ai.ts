import "dotenv/config";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createAnalyzer, PROMPT_VERSION } from "../server/ai.js";

const analyzer = createAnalyzer();
if (!analyzer.enabled) {
  console.error(
    "未配置 DEEPSEEK_API_KEY。没有调用模型，也没有生成虚假的评测成绩。",
  );
  process.exitCode = 1;
} else if (!process.argv.includes("--allow-paid-calls")) {
  console.error(
    "本命令会将 10 条合成题目发送给 DeepSeek，可能计费。确认后运行 npm.cmd run eval:ai -- --allow-paid-calls",
  );
  process.exitCode = 1;
} else {
  const cases = JSON.parse(
    await readFile(new URL("../eval/cases.json", import.meta.url), "utf8"),
  ) as {
    id: string;
    problem: string;
    work: string;
    expectedTopic: string | null;
    expectedUncertain: boolean;
  }[];
  const results: Record<string, unknown>[] = [];
  for (const c of cases) {
    const started = performance.now();
    try {
      const output = await analyzer.analyze(c.problem, c.work);
      const matchesDraft =
        output.topic === c.expectedTopic &&
        (output.cause === "uncertain") === c.expectedUncertain;
      results.push({
        id: c.id,
        ok: true,
        matchesDraft,
        elapsedMs: Math.round(performance.now() - started),
        output,
      });
      console.log(
        `${c.id}: ${matchesDraft ? "matches draft label" : "needs review"}`,
      );
    } catch (error) {
      results.push({
        id: c.id,
        ok: false,
        matchesDraft: false,
        elapsedMs: Math.round(performance.now() - started),
        error: error instanceof Error ? error.message : "unknown",
      });
      console.log(`${c.id}: request/validation failed`);
    }
  }
  await mkdir("eval/results", { recursive: true });
  const file = `eval/results/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  const report = {
    warning:
      "合成测试集的预期标签由 AI 辅助起草，尚需人工复核。标签一致率不是线上准确率，也不是业务提升。",
    createdAt: new Date().toISOString(),
    model: process.env.DEEPSEEK_MODEL || "deepseek-flash",
    promptVersion: PROMPT_VERSION,
    count: results.length,
    validResponses: results.filter((r) => r.ok).length,
    draftLabelMatches: results.filter((r) => r.matchesDraft).length,
    results,
  };
  await writeFile(file, JSON.stringify(report, null, 2));
  console.log(`Report: ${file}`);
}
