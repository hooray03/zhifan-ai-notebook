import express from "express";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Mistake, Practice, PracticeResult } from "../shared/domain.js";
import { causeSchema, topicSchema } from "./validation.js";
import { exercises } from "./content.js";
import { Store } from "./store.js";
import type { Analyzer } from "./ai.js";
import { nextReview, sameAnswer } from "./math.js";
import { selectReview } from "./recommend.js";
import { protectFeedback } from "./arithmetic-check.js";
import { historySamples } from "./demo.js";
import { invalidLabels, invalidFormat } from "./ai.js";

class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const revisionSchema = z.number().int().nonnegative();
const createSchema = z
  .object({
    id: z.string().uuid(),
    problem: z.string().trim().min(3).max(2000),
    work: z.string().trim().min(1).max(2000),
    textConfirmed: z.literal(true),
  })
  .strict();
const confirmSchema = z
  .object({ revision: revisionSchema, topic: topicSchema, cause: causeSchema })
  .strict();
const answerSchema = z
  .object({
    answer: z.string().trim().min(1).max(40),
    checkpoint: z.string().trim().min(1).max(40).optional(),
  })
  .strict();

export function createApp(
  store: Store,
  analyzer: Analyzer,
  dist = path.resolve("dist"),
) {
  const app = express();
  app.disable("x-powered-by");
  // Local-only tool: reject cross-site browser writes; no permissive CORS.
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!["127.0.0.1", "localhost"].includes(req.hostname))
      return res.status(403).json({ error: "仅接受本机主机名。" });
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const origin = req.get("origin");
      if (origin) {
        try {
          if (!["127.0.0.1", "localhost"].includes(new URL(origin).hostname))
            throw new Error();
        } catch {
          return res.status(403).json({ error: "仅支持本机页面操作。" });
        }
      }
      if (!req.is("application/json"))
        return res.status(415).json({ error: "请求必须使用 JSON。" });
    }
    next();
  });
  app.use(express.json({ limit: "24kb" }));
  const running = new Set<string>();
  const lastAnalysis = new Map<string, number>();
  const route =
    (fn: (req: express.Request, res: express.Response) => unknown) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) =>
      Promise.resolve()
        .then(() => fn(req, res))
        .catch(next);
  const get = (id: string): Mistake => {
    const item = store.get(id);
    if (!item) throw new ApiError(404, "未找到这道错题。");
    return item;
  };
  app.get("/api/health", (_req, res) =>
    res.json({ ok: true, aiEnabled: analyzer.enabled }),
  );
  app.get("/api/snapshot", (_req, res) =>
    res.json(store.snapshot(analyzer.enabled)),
  );
  app.get("/api/samples", (_req, res) =>
    res.json(
      historySamples.map(({ diagnosis: _diagnosis, ...sample }) => sample),
    ),
  );
  app.post(
    "/api/samples/import",
    route((_req, res) => {
      const now = Date.now();
      store.transaction(() => {
        if (store.db.prepare("DELETE FROM hidden_samples").run().changes)
          store.event("samples_restored", "samples");
        const current = new Set(store.all().map((m) => m.sampleId));
        historySamples.forEach((sample, i) => {
          if (current.has(sample.id)) return;
          const { topic, cause } = sample.diagnosis;
          store.insert({
            id: randomUUID(),
            sampleId: sample.id,
            source: "sample",
            problem: sample.problem,
            work: sample.work,
            diagnosis: sample.diagnosis,
            analysisSource: "curated",
            analysisMs: null,
            analysisError: null,
            topic,
            cause: topic ? cause : null,
            confirmed: !!topic,
            revision: 0,
            createdAt: new Date(now - historySamples.length + i).toISOString(),
          });
        });
      });
      res.json(store.snapshot(analyzer.enabled));
    }),
  );
  app.delete(
    "/api/samples",
    route((req, res) => {
      z.object({ confirm: z.literal(true) })
        .strict()
        .parse(req.body);
      store.transaction(() => {
        const samples = store
          .all()
          .filter((m) => m.source === "sample" && m.sampleId);
        const active = store.active();
        const activeId = active && store.practice(active.id)?.mistake_id;
        if (samples.some((m) => m.id === activeId || running.has(m.id)))
          throw new ApiError(409, "请先完成或退出示例练习，并等待分析结束。");
        if (samples.length) {
          store.db.exec(
            "INSERT INTO hidden_samples SELECT id FROM visible_mistakes WHERE sample_id IS NOT NULL",
          );
          store.event("samples_hidden", "samples");
        }
      });
      res.json(store.snapshot(analyzer.enabled));
    }),
  );
  app.post(
    "/api/mistakes",
    route((req, res) => {
      const data = createSchema.parse(req.body);
      const existing = store.get(data.id);
      if (existing) {
        if (existing.problem !== data.problem || existing.work !== data.work)
          throw new ApiError(409, "重复请求的内容不同，请刷新后重试。");
        return res.json(existing);
      }
      if (store.all().length >= 300)
        throw new ApiError(409, "本地验证版最多保存 300 道错题。");
      const item: Mistake = {
        id: data.id,
        problem: data.problem,
        work: data.work,
        sampleId: null,
        source: "manual",
        diagnosis: null,
        analysisSource: null,
        analysisMs: null,
        analysisError: null,
        topic: null,
        cause: null,
        confirmed: false,
        revision: 0,
        createdAt: new Date().toISOString(),
      };
      store.transaction(() => store.insert(item));
      res.status(201).json(item);
    }),
  );
  app.post(
    "/api/mistakes/:id/analyze",
    route(async (req, res) => {
      z.object({ consent: z.literal(true), revision: revisionSchema })
        .strict()
        .parse(req.body);
      const item = get(req.params.id);
      if (item.revision !== req.body.revision)
        throw new ApiError(409, "内容已更新，请刷新后分析。");
      // A fresh suggestion never replaces the saved classification.
      if (item.confirmed && item.source !== "sample")
        throw new ApiError(409, "已确认的归类不会被 AI 覆盖，请直接人工修改。");
      if (!analyzer.enabled)
        throw new ApiError(
          503,
          "未配置模型密钥。错题已保存，你仍可以人工归类或体验样例。",
        );
      if (running.has(item.id) || running.size >= 2)
        throw new ApiError(429, "已有分析正在进行，请稍后重试。");
      if (Date.now() - (lastAnalysis.get(item.id) ?? 0) < 10000)
        throw new ApiError(429, "请等待 10 秒后再分析。");
      running.add(item.id);
      lastAnalysis.set(item.id, Date.now());
      const started = performance.now();
      try {
        const diagnosis = await analyzer.analyze(item.problem, item.work);
        const current = get(item.id);
        if (current.revision !== item.revision)
          throw new ApiError(
            409,
            "分析期间归类已被修改，本次结果未覆盖你的修改。",
          );
        const updated = protectFeedback({
          ...current,
          diagnosis,
          analysisSource: "model" as const,
          analysisMs: Math.round(performance.now() - started),
          analysisError: null,
          revision: current.revision + 1,
        });
        store.transaction(() => {
          store.save(updated);
          store.event(
            updated.analysisSource === "local"
              ? "arithmetic_conflict"
              : "analysis_succeeded",
            item.id,
          );
        });
        res.json(updated);
      } catch (error) {
        if (error instanceof ApiError) throw error;
        const allowed = [
          "只有结果，不能据此判断错因。",
          "暂不归因时不能给出确定的分类或证据。",
          "模型未提供可核对的步骤证据，请人工归类。",
          invalidLabels,
          invalidFormat,
          "模型输出不完整，请重试或人工归类。",
          "模型服务限流，请稍后重试或人工归类。",
          "模型请求失败，请检查服务端配置或人工归类。",
        ];
        const message =
          error instanceof Error && error.name === "TimeoutError"
            ? "模型分析超过 15 秒。题目已保存，可以人工归类。"
            : error instanceof Error && allowed.includes(error.message)
              ? error.message
              : "模型输出或连接异常，请人工归类。";
        const current = get(item.id);
        if (current.revision === item.revision)
          store.save({
            ...current,
            analysisError: message,
            revision: current.revision + 1,
          });
        throw new ApiError(502, message);
      } finally {
        running.delete(item.id);
      }
    }),
  );
  app.put(
    "/api/mistakes/:id/text",
    route((req, res) => {
      const input = createSchema
        .omit({ id: true })
        .extend({ revision: revisionSchema })
        .strict()
        .parse(req.body);
      const updated = store.transaction(() => {
        const item = get(req.params.id);
        if (item.revision !== input.revision)
          throw new ApiError(409, "记录已更新，请刷新后再修改。");
        if (item.confirmed)
          throw new ApiError(409, "只能修改尚未确认归类的题目。");
        if (item.work === input.work && item.problem === input.problem)
          return item;
        const next: Mistake = {
          ...item,
          problem: input.problem,
          work: input.work,
          revision: item.revision + 1,
          diagnosis: null,
          analysisError: null,
          analysisSource: null,
          analysisMs: null,
        };
        store.save(next);
        store.event("text_revised", item.id);
        return next;
      });
      res.json(updated);
    }),
  );
  app.put(
    "/api/mistakes/:id/classification",
    route((req, res) => {
      const data = confirmSchema.parse(req.body);
      const item = get(req.params.id);
      if (item.revision !== data.revision)
        throw new ApiError(409, "归类已被修改，请刷新后再操作。");
      const active = store.active();
      if (active && store.practice(active.id)?.mistake_id === item.id)
        throw new ApiError(409, "请先完成或退出这道题关联的复习，再修改归类。");
      const updated = {
        ...item,
        topic: data.topic,
        cause: data.cause,
        confirmed: true,
        analysisError: null,
        revision: item.revision + 1,
      };
      store.transaction(() => {
        store.save(updated);
        store.event(
          item.confirmed
            ? "classification_corrected"
            : "classification_confirmed",
          item.id,
        );
      });
      res.json(updated);
    }),
  );
  app.post(
    "/api/practices",
    route((req, res) => {
      const { topic, mistakeId } = z
        .object({ topic: topicSchema, mistakeId: z.string().uuid().optional() })
        .strict()
        .parse(req.body);
      const result = store.transaction(() => {
        const active = store.active();
        if (active) {
          if (
            active.topic !== topic ||
            (mistakeId && store.practice(active.id)?.mistake_id !== mistakeId)
          )
            throw new ApiError(409, "请先完成或退出当前复习，再切换知识点。");
          return active;
        }
        const related = store
          .all()
          .filter((m) => m.confirmed && m.topic === topic);
        if (
          !related.length ||
          (mistakeId && !related.some((m) => m.id === mistakeId))
        )
          throw new ApiError(409, "请先确认这个知识点下的一道错题。");
        const counts = store.db
          .prepare(
            "SELECT mistake_id, COUNT(*) AS n FROM visible_practices WHERE result IS NOT NULL GROUP BY mistake_id",
          )
          .all() as unknown as { mistake_id: string; n: number }[];
        const count = new Map(counts.map((r) => [r.mistake_id, r.n]));
        const frequency = new Map<string, number>();
        for (const m of related) {
          if (m.cause && m.cause !== "uncertain")
            frequency.set(m.cause, (frequency.get(m.cause) ?? 0) + 1);
        }
        const occurrences = (m: Mistake) => frequency.get(m.cause ?? "") ?? 0;
        related.sort(
          (a, b) =>
            Number(b.id === mistakeId) - Number(a.id === mistakeId) ||
            Number(a.source === "sample") - Number(b.source === "sample") ||
            (count.get(a.id) ?? 0) - (count.get(b.id) ?? 0) ||
            occurrences(b) - occurrences(a) ||
            a.createdAt.localeCompare(b.createdAt) ||
            a.id.localeCompare(b.id),
        );
        const history = store.db
          .prepare(
            "SELECT exercise_id, result FROM visible_practices WHERE topic=? AND result IS NOT NULL ORDER BY seq DESC LIMIT 2",
          )
          .all(topic) as unknown as { exercise_id: string; result: string }[];
        const last = history[0];
        const bank = exercises.filter((e) => e.topic === topic);
        const { exercise, reason, checkpoint } = selectReview(
          bank,
          last && {
            id: last.exercise_id,
            correct: (JSON.parse(last.result) as PracticeResult).correct,
          },
          related[0].cause ?? "uncertain",
          history[1]?.exercise_id,
        );
        const practice: Practice = {
          id: randomUUID(),
          topic,
          question: exercise.question,
          checkpointPrompt: checkpoint?.prompt,
          reason:
            (mistakeId
              ? "针对刚选的错题。"
              : occurrences(related[0]) > 1
                ? `这个知识点的 ${related.length} 道错题中，${occurrences(related[0])} 道有相同错误表现。`
                : "") + reason,
          createdAt: new Date().toISOString(),
          completed: false,
          result: null,
        };
        store.db
          .prepare("INSERT INTO practices VALUES (?, ?, ?, ?, ?, NULL)")
          .run(
            practice.id,
            topic,
            related[0].id,
            exercise.id,
            JSON.stringify(practice),
          );
        store.event("practice_started", practice.id);
        return practice;
      });
      res.json(result);
    }),
  );
  app.post(
    "/api/practices/:id/answer",
    route((req, res) => {
      const { answer, checkpoint } = answerSchema.parse(req.body);
      const result = store.transaction(() => {
        const row = store.practice(req.params.id);
        if (!row) throw new ApiError(404, "未找到这次复习。");
        if (row.result) return store.practiceView(row);
        const exercise = exercises.find((e) => e.id === row.exercise_id)!;
        const finalCorrect = sameAnswer(answer, exercise.answer);
        if (finalCorrect === null)
          throw new ApiError(
            400,
            "请输入整数、小数或分数，例如 -2、1.5、3/2；不支持表达式。",
          );
        // The stored prompt distinguishes new checks from older, unfinished sessions.
        let check: PracticeResult["checkpoint"];
        if (store.practiceView(row).checkpointPrompt) {
          const expected = exercise.checkpoint?.answer;
          if (
            !expected ||
            !checkpoint ||
            checkpoint.normalize("NFKC").includes("=")
          )
            throw new ApiError(400, "请先填写方框中的数，不要写等式。");
          const stepCorrect = sameAnswer(checkpoint, expected);
          if (stepCorrect === null)
            throw new ApiError(400, "方框中请填写整数、小数或分数。");
          check = {
            submitted: checkpoint,
            answer: expected,
            correct: stepCorrect,
            finalCorrect,
          };
        }
        const correct = finalCorrect && (check?.correct ?? true);
        const summary = store
          .snapshot(analyzer.enabled)
          .topics.find((t) => t.topic === row.topic)!;
        const result: PracticeResult = {
          checkpoint: check,
          correct,
          answer: exercise.answer,
          explanation: exercise.explanation,
          submitted: answer,
          ...nextReview(correct, summary.streak),
        };
        store.db
          .prepare(
            "UPDATE practices SET result=? WHERE id=? AND result IS NULL",
          )
          .run(JSON.stringify(result), row.id);
        store.event("practice_submitted", row.id);
        return store.practiceView(store.practice(row.id)!);
      });
      res.json(result);
    }),
  );
  app.delete(
    "/api/practices/:id",
    route((req, res) => {
      const row = store.practice(req.params.id);
      if (!row) throw new ApiError(404, "未找到这次复习。");
      if (row.result) throw new ApiError(409, "已提交的复习不能撤销。");
      store.transaction(() => {
        store.db.prepare("DELETE FROM practices WHERE id=?").run(row.id);
        store.event("practice_abandoned", row.id);
      });
      res.json({ ok: true });
    }),
  );
  app.get("/api/export", (_req, res) => {
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="notebook-export.json"',
    );
    const rows = store.db
      .prepare(
        "SELECT id FROM visible_practices WHERE result IS NOT NULL ORDER BY seq",
      )
      .all() as unknown as { id: string }[];
    res.json({
      exportedAt: new Date().toISOString(),
      ...store.snapshot(analyzer.enabled),
      history: rows.map((row) => store.practiceView(store.practice(row.id)!)),
    });
  });
  app.use("/api", (_req, res) =>
    res.status(404).json({ error: "接口不存在。" }),
  );
  if (existsSync(path.join(dist, "index.html"))) {
    app.use(express.static(dist));
    app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
  }
  app.use(
    (
      error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (error instanceof z.ZodError)
        return res
          .status(400)
          .json({ error: "输入不符合要求，请检查必填字段、长度和选项。" });
      if (error instanceof ApiError)
        return res.status(error.status).json({ error: error.message });
      if (error instanceof SyntaxError)
        return res.status(400).json({ error: "JSON 格式错误。" });
      if (
        typeof error === "object" &&
        error &&
        "type" in error &&
        error.type === "entity.too.large"
      )
        return res.status(413).json({ error: "输入内容过长。" });
      console.error(
        "Request failed:",
        error instanceof Error ? error.name : "unknown",
      );
      res
        .status(500)
        .json({ error: "服务暂时异常，已保存的记录不会被清空。请稍后重试。" });
    },
  );
  return app;
}
