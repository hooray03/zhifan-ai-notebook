import "dotenv/config";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createAnalyzer, PROMPT_VERSION } from "../server/ai.js";
import {
  compareDraft,
  evaluationSet,
  summarize,
  suites,
  parseOptions,
  validateSuites,
} from "./evaluation.js";

const { suite, checkOnly, paid } = parseOptions(process.argv.slice(2));
async function load(name: keyof typeof suites) {
  return evaluationSet.parse(
    JSON.parse(
      await readFile(
        new URL("../eval/" + suites[name] + ".json", import.meta.url),
        "utf8",
      ),
    ),
  );
}
if (checkOnly) {
  const groups = {
    regression: await load("regression"),
    dev: await load("dev"),
    holdout: await load("holdout"),
  };
  const counts = validateSuites(groups);
  console.log(
    "离线校验通过：回归 11、开发 19、独立测试 20。未调用模型，不是准确率。",
    counts,
  );
  process.exit(0);
}
const cases = await load(suite);
const analyzer = createAnalyzer();
if (!analyzer.enabled) {
  console.error(
    "未配置 DEEPSEEK_API_KEY。没有调用模型，也没有生成虚假的评测成绩。",
  );
  process.exitCode = 1;
} else if (!paid) {
  console.error(
    `本命令会将 ${suite} 的 ${cases.length} 条合成题目发送给 DeepSeek，可能计费。确认后运行 npm.cmd run eval:ai -- --suite=${suite} --allow-paid-calls`,
  );
  process.exitCode = 1;
} else {
  const results = [];
  for (const c of cases) {
    const started = performance.now();
    try {
      const output = await analyzer.analyze(c.problem, c.work);
      const comparison = compareDraft(c, output);
      results.push({
        ...c,
        ok: true as const,
        ...comparison,
        elapsedMs: Math.round(performance.now() - started),
        output,
      });
      console.log(
        `${c.id}: ${comparison.matchesDraft ? "与草案一致" : "需检查差异"}`,
      );
    } catch (error) {
      results.push({
        ...c,
        ok: false as const,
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
    suite,
    concrete: summarize(results.filter((r) => r.expectedTopic !== null)),
    abstention: summarize(results.filter((r) => r.expectedTopic === null)),
    ...summarize(results),
    results,
  };
  await writeFile(file, JSON.stringify(report, null, 2));
  console.log(
    `三项均与草案一致：${report.draftLabelMatches}/${report.count}；请求或校验失败：${report.failedRequestsOrValidation}。解释和追问仍需人工审阅。`,
  );
  if (report.failedRequestsOrValidation) process.exitCode = 1;
  console.log(`Report: ${file}`);
}
