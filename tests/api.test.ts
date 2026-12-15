import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { Store } from "../server/store.js";
import { createApp } from "../server/app.js";
import { samples } from "../server/content.js";
import type { Analyzer } from "../server/ai.js";
import { createAnalyzer, invalidLabels } from "../server/ai.js";
import type { Mistake, Practice, Snapshot } from "../shared/domain.js";

async function fixture(
  analyzer: Analyzer = {
    enabled: false,
    analyze: async () => {
      throw new Error("offline");
    },
  },
  file = ":memory:",
) {
  const store = new Store(file);
  const server = createApp(store, analyzer, "/missing-dist").listen(
    0,
    "127.0.0.1",
  );
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  async function request<T = any>(
    url: string,
    method = "GET",
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const response = await fetch(base + url, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: (await response.json()) as T };
  }
  return {
    store,
    request,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    },
  };
}

test("revising incomplete work invalidates advice without duplicating or overwriting confirmed records", async () => {
  const f = await fixture();
  try {
    const snap = (await f.request<Snapshot>("/api/samples/import", "POST", {}))
      .data;
    const item = snap.mistakes.find((m) => m.sampleId === "uncertain-a")!;
    assert.ok(item.diagnosis);
    const path = "/api/mistakes/" + item.id;
    const body = {
      problem: item.problem,
      work: item.work + " 补充：两边同减 2",
      textConfirmed: true,
      revision: item.revision,
    };
    assert.equal(
      (
        await f.request(path + "/text", "PUT", {
          ...body,
          textConfirmed: false,
        })
      ).status,
      400,
    );
    const saved = await f.request<Mistake>(path + "/text", "PUT", body);
    assert.equal(saved.status, 200);
    assert.equal(saved.data.diagnosis, null);
    assert.equal(saved.data.analysisSource, null);
    assert.equal((await f.request(path + "/text", "PUT", body)).status, 409);
    const after = (await f.request<Snapshot>("/api/snapshot")).data;
    assert.equal(after.metrics.total, snap.metrics.total);
    assert.equal(after.mistakes.find((m) => m.id === item.id)?.work, body.work);
    const confirmed = await f.request<Mistake>(
      path + "/classification",
      "PUT",
      { revision: saved.data.revision, topic: "balance", cause: "procedure" },
    );
    assert.equal(confirmed.status, 200);
    assert.equal(
      (
        await f.request(path + "/text", "PUT", {
          ...body,
          revision: confirmed.data.revision,
        })
      ).status,
      409,
    );
  } finally {
    await f.close();
  }
});

test("checkpoint survives reload, requires both answers and chooses the next exercise from both", async () => {
  for (const [step, answer, correct] of [
    ["30/2", "20", true],
    ["3", "20", false],
    ["15", "18", false],
  ] as const) {
    const f = await fixture();
    try {
      const snap = (
        await f.request<Snapshot>("/api/samples/import", "POST", {})
      ).data;
      const item = snap.mistakes.find(
        (m) => m.diagnosis?.topic === "denominator",
      )!;
      await f.request("/api/mistakes/" + item.id + "/classification", "PUT", {
        topic: "denominator",
        cause: "procedure",
        revision: item.revision,
      });
      const start = async () =>
        (
          await f.request<Practice>("/api/practices", "POST", {
            topic: "denominator",
          })
        ).data;
      const practice = await start();
      assert.ok(practice.checkpointPrompt);
      assert.equal(
        (await f.request<Snapshot>("/api/snapshot")).data.activePractice
          ?.checkpointPrompt,
        practice.checkpointPrompt,
      );
      const url = "/api/practices/" + practice.id + "/answer";
      for (const checkpoint of [undefined, "x=15", "1/0"]) {
        assert.equal(
          (await f.request(url, "POST", { answer, checkpoint })).status,
          400,
        );
      }
      const result = (
        await f.request<Practice>(url, "POST", { answer, checkpoint: step })
      ).data.result!;
      assert.equal(result.correct, correct);
      assert.equal(result.checkpoint?.correct, step !== "3");
      assert.equal(result.checkpoint?.finalCorrect, answer === "20");
      const next = await start();
      assert.equal(next.reason.includes("试试变式"), correct);
    } finally {
      await f.close();
    }
  }
});

test("direct practice follows the selected mistake, not an older record on the same topic", async () => {
  const f = await fixture();
  try {
    const ids = [randomUUID(), randomUUID()];
    for (const [i, id] of ids.entries()) {
      await f.request("/api/mistakes", "POST", {
        id,
        problem: "解方程：2(x+3)=14",
        work: i ? "2x+3=14" : "2x+5=14",
        textConfirmed: true,
      });
      await f.request("/api/mistakes/" + id + "/classification", "PUT", {
        topic: "distribution",
        cause: i ? "procedure" : "arithmetic",
        revision: 0,
      });
    }
    const open = (mistakeId: string) =>
      f.request<Practice>("/api/practices", "POST", {
        topic: "distribution",
        mistakeId,
      });
    assert.equal((await open(randomUUID())).status, 409);
    const started = await open(ids[1]);
    assert.equal(started.status, 200);
    assert.ok(started.data.checkpointPrompt);
    assert.equal(f.store.practice(started.data.id)?.mistake_id, ids[1]);
    assert.equal((await open(ids[0])).status, 409);
    assert.equal((await open(ids[1])).data.id, started.data.id);
  } finally {
    await f.close();
  }
});

test("optional samples: consent, no artificial scores, safe cleanup and personal history", async () => {
  let calls = 0;
  const f = await fixture({
    enabled: true,
    analyze: async () => {
      calls++;
      return samples[0].diagnosis;
    },
  });
  try {
    const id = randomUUID();
    await f.request("/api/mistakes", "POST", {
      id,
      problem: "5x=10",
      work: "x=3",
      textConfirmed: true,
    });
    await f.request("/api/mistakes/" + id + "/classification", "PUT", {
      revision: 0,
      topic: "balance",
      cause: "uncertain",
    });
    const p = (
      await f.request<Practice>("/api/practices", "POST", { topic: "balance" })
    ).data;
    await f.request("/api/practices/" + p.id + "/answer", "POST", {
      answer: "4",
    });
    const before = (await f.request<Snapshot>("/api/snapshot")).data;
    const snap = (await f.request<Snapshot>("/api/samples/import", "POST", {}))
      .data;
    assert.equal(snap.metrics.total, 21);
    assert.equal(snap.metrics.reviewed, 1);
    assert.equal(snap.metrics.pending, 2);
    assert.equal(calls, 0);
    const sample = snap.mistakes.find((m) => m.sampleId === "sign-a")!;
    const url = "/api/mistakes/" + sample.id + "/analyze";
    assert.equal(
      (await f.request(url, "POST", { revision: 0, consent: false })).status,
      400,
    );
    assert.equal(calls, 0);
    const analyzed = (
      await f.request<Mistake>(url, "POST", { revision: 0, consent: true })
    ).data;
    assert.equal(calls, 1);
    assert.equal(analyzed.analysisSource, "model");
    assert.equal(analyzed.topic, sample.topic);
    assert.equal(analyzed.confirmed, true);
    const exercise = (
      await f.request<Practice>("/api/practices", "POST", {
        topic: "transposition",
      })
    ).data;
    const clear = () =>
      f.request<Snapshot>("/api/samples", "DELETE", { confirm: true });
    assert.equal((await clear()).status, 409);
    await f.request("/api/practices/" + exercise.id + "/answer", "POST", {
      answer: "5",
    });
    assert.equal((await f.request("/api/samples", "DELETE", {})).status, 400);
    const visible = (await f.request<Snapshot>("/api/snapshot")).data;
    const hidden = {
      ...before,
      metrics: { ...before.metrics, samplesHidden: true },
    };
    assert.deepEqual((await clear()).data, hidden);
    assert.deepEqual((await clear()).data, hidden);
    const exported = (await f.request<{ history: Practice[] }>("/api/export"))
      .data;
    assert.deepEqual(
      exported.history.map((h) => h.id),
      [p.id],
    );
    assert.equal(f.store.practice(exercise.id), undefined);
    assert.ok(f.store.practice(p.id));
    assert.deepEqual(
      (await f.request<Snapshot>("/api/samples/import", "POST", {})).data,
      visible,
    );
    assert.ok(f.store.practice(exercise.id)?.result);
    assert.equal(calls, 1);
  } finally {
    await f.close();
  }
});

test("import, confirm, practice, grade: persisted and idempotent complete flow", async () => {
  const f = await fixture();
  try {
    const empty = await f.request<Snapshot>("/api/snapshot");
    assert.equal(empty.data.metrics.reviewRate, null);
    assert.equal(empty.data.metrics.aiCoverage, null);
    const imported = await f.request<Snapshot>(
      "/api/samples/import",
      "POST",
      {},
    );
    assert.equal(imported.data.metrics.total, 20);
    assert.equal(imported.data.metrics.confirmed, 18);
    assert.equal(
      (await f.request<Snapshot>("/api/samples/import", "POST", {})).data
        .metrics.total,
      20,
    );
    const item = imported.data.mistakes.find((m) => m.sampleId === "sign-a")!;
    const classification = {
      revision: item.revision,
      topic: "transposition",
      cause: "arithmetic",
    };
    assert.equal(
      (
        await f.request(
          `/api/mistakes/${item.id}/classification`,
          "PUT",
          classification,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await f.request(
          `/api/mistakes/${item.id}/classification`,
          "PUT",
          classification,
        )
      ).status,
      409,
    );
    const p = await f.request<Practice>("/api/practices", "POST", {
      topic: "transposition",
    });
    assert.equal(p.status, 200);
    assert.equal(p.data.result, null);
    assert.ok(!JSON.stringify(p.data).includes("explanation"));
    assert.equal(
      (
        await f.request<Practice>("/api/practices", "POST", {
          topic: "transposition",
        })
      ).data.id,
      p.data.id,
    );
    assert.equal(
      (await f.request("/api/practices", "POST", { topic: "balance" })).status,
      409,
    );
    assert.equal(
      (
        await f.request(`/api/mistakes/${item.id}/classification`, "PUT", {
          ...classification,
          revision: 1,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await f.request(`/api/practices/${p.data.id}/answer`, "POST", {
          answer: "1/0",
        })
      ).status,
      400,
    );
    const graded = await f.request<Practice>(
      `/api/practices/${p.data.id}/answer`,
      "POST",
      { answer: "x=5" },
    );
    assert.equal(graded.data.result!.correct, true);
    const duplicate = await f.request<Practice>(
      `/api/practices/${p.data.id}/answer`,
      "POST",
      { answer: "99" },
    );
    assert.deepEqual(duplicate.data.result, graded.data.result);
    const snapshot = (await f.request<Snapshot>("/api/snapshot")).data;
    assert.equal(snapshot.metrics.reviewed, 1);
    assert.equal(snapshot.metrics.reviewRate, 1 / 20);
    assert.equal(snapshot.metrics.aiCoverage, null);
    assert.equal(
      snapshot.topics.find((t) => t.topic === "transposition")!.attempts,
      1,
    );
    assert.equal(snapshot.activePractice, null);
  } finally {
    await f.close();
  }
});

test("input validation, manual classification, true model coverage denominator and cross-site guard", async () => {
  const f = await fixture({
    enabled: true,
    analyze: async () => samples[0].diagnosis,
  });
  try {
    const input = {
      id: randomUUID(),
      problem: samples[0].problem,
      work: samples[0].work,
      textConfirmed: true,
    };
    assert.equal(
      (
        await f.request("/api/mistakes", "POST", {
          ...input,
          textConfirmed: false,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await f.request("/api/mistakes", "POST", input, {
          Origin: "https://evil.example",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await f.request("/api/mistakes", "POST", {
          ...input,
          problem: "a".repeat(2001),
        })
      ).status,
      400,
    );
    assert.equal((await f.request("/api/mistakes", "POST", input)).status, 201);
    assert.equal((await f.request("/api/mistakes", "POST", input)).status, 200);
    assert.equal(
      (await f.request("/api/mistakes", "POST", { ...input, work: "changed" }))
        .status,
      409,
    );
    assert.equal(
      (
        await f.request(`/api/mistakes/${input.id}/analyze`, "POST", {
          consent: false,
          revision: 0,
        })
      ).status,
      400,
    );
    const analysis = await f.request<Mistake>(
      `/api/mistakes/${input.id}/analyze`,
      "POST",
      { consent: true, revision: 0 },
    );
    assert.equal(analysis.status, 200);
    assert.equal(analysis.data.analysisSource, "model");
    assert.ok(analysis.data.analysisMs! >= 0);
    assert.equal(analysis.data.confirmed, false);
    const snap = (await f.request<Snapshot>("/api/snapshot")).data;
    assert.equal(snap.metrics.aiCoverage, 1);
    assert.equal(snap.metrics.confirmed, 0);
    assert.equal(
      (await f.request("/api/practices", "POST", { topic: "transposition" }))
        .status,
      409,
    );
    assert.equal(
      (
        await f.request("/api/practices/missing/answer", "POST", {
          answer: "5",
        })
      ).status,
      404,
    );
  } finally {
    await f.close();
  }
});

test("model output with an invalid topic is rejected once and can be manually classified", async () => {
  let calls = 0;
  const f = await fixture(
    createAnalyzer({ DEEPSEEK_API_KEY: "test-only" }, async () => {
      calls++;
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                ...samples[0].diagnosis,
                topic: "arithmetic",
              }),
            },
          },
        ],
      });
    }),
  );
  try {
    const id = randomUUID();
    const path = "/api/mistakes/" + id;
    await f.request("/api/mistakes", "POST", {
      id,
      problem: samples[0].problem,
      work: samples[0].work,
      textConfirmed: true,
    });
    const failed = await f.request(path + "/analyze", "POST", {
      consent: true,
      revision: 0,
    });
    assert.equal(failed.status, 502);
    assert.equal(calls, 1);
    const snap = (await f.request<Snapshot>("/api/snapshot")).data;
    const row = snap.mistakes[0];
    assert.equal(row.analysisError, invalidLabels);
    assert.equal(row.diagnosis, null);
    assert.equal(snap.metrics.aiCoverage, 0);
    assert.equal(snap.metrics.confirmed, 0);
    const fixed = await f.request<Mistake>(path + "/classification", "PUT", {
      revision: row.revision,
      topic: "transposition",
      cause: "arithmetic",
    });
    assert.equal(fixed.status, 200);
    assert.equal(fixed.data.confirmed, true);
    assert.equal(fixed.data.analysisError, null);
  } finally {
    await f.close();
  }
});

test("a false all-clear is replaced by a persistent local warning, not an AI classification", async () => {
  const f = await fixture({
    enabled: true,
    analyze: async () => ({
      ...samples[5].diagnosis,
      explanation: "步骤正确，未发现明显错误。",
    }),
  });
  try {
    const id = randomUUID(),
      path = "/api/mistakes/" + id;
    const work = "3x=21\nx=21/3\nx=6";
    const input = {
      id,
      work,
      problem: "解方程：3x-9=12。",
      textConfirmed: true,
    };
    await f.request("/api/mistakes", "POST", input);
    const response = await f.request<Mistake>(path + "/analyze", "POST", {
      revision: 0,
      consent: true,
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.analysisSource, "local");
    assert.equal(response.data.diagnosis?.cause, "uncertain");
    assert.match(response.data.diagnosis!.explanation, /第 2、3 行/);
    const snap = (await f.request<Snapshot>("/api/snapshot")).data;
    assert.equal(snap.metrics.aiCoverage, 0);
    assert.equal(snap.metrics.confirmed, 0);
    assert.equal(snap.mistakes[0].work, work);
    assert.doesNotMatch(JSON.stringify(snap), /步骤正确/);
    assert.equal(snap.mistakes[0].analysisSource, "local");
    const edited = await f.request<Mistake>(path + "/text", "PUT", {
      problem: input.problem,
      work: work.replace("x=6", "x=7"),
      revision: response.data.revision,
      textConfirmed: true,
    });
    assert.equal(edited.data.diagnosis, null);
    assert.equal(edited.data.analysisSource, null);
  } finally {
    await f.close();
  }
});

test("offline and timeout retain original record and allow manual recovery", async () => {
  for (const enabled of [false, true]) {
    const f = await fixture({
      enabled,
      analyze: async () => {
        throw new DOMException("timeout", "TimeoutError");
      },
    });
    try {
      const id = randomUUID();
      await f.request("/api/mistakes", "POST", {
        id,
        problem: "2x+3=11",
        work: "x=7",
        textConfirmed: true,
      });
      const response = await f.request(`/api/mistakes/${id}/analyze`, "POST", {
        consent: true,
        revision: 0,
      });
      assert.equal(response.status, enabled ? 502 : 503);
      const record = (await f.request<Snapshot>("/api/snapshot")).data
        .mistakes[0];
      assert.equal(record.problem, "2x+3=11");
      assert.equal(record.analysisSource, null);
      assert.equal(
        (
          await f.request(`/api/mistakes/${id}/classification`, "PUT", {
            revision: record.revision,
            topic: "transposition",
            cause: "uncertain",
          })
        ).status,
        200,
      );
    } finally {
      await f.close();
    }
  }
});

test("late AI response cannot overwrite manual correction", async () => {
  let release!: () => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const f = await fixture({
    enabled: true,
    analyze: async () => {
      started();
      await hold;
      return samples[0].diagnosis;
    },
  });
  try {
    const id = randomUUID();
    await f.request("/api/mistakes", "POST", {
      id,
      problem: samples[0].problem,
      work: samples[0].work,
      textConfirmed: true,
    });
    const pending = f.request(`/api/mistakes/${id}/analyze`, "POST", {
      consent: true,
      revision: 0,
    });
    await ready;
    await f.request(`/api/mistakes/${id}/classification`, "PUT", {
      revision: 0,
      topic: "balance",
      cause: "uncertain",
    });
    release();
    assert.equal((await pending).status, 409);
    assert.equal(f.store.get(id)!.topic, "balance");
  } finally {
    release();
    await f.close();
  }
});

test("SQLite preserves pending practice and result across process-style reopening", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "notebook-test-"));
  const file = path.join(directory, "test.sqlite");
  let f = await fixture(undefined, file);
  try {
    const snap = (await f.request<Snapshot>("/api/samples/import", "POST", {}))
      .data;
    const item = snap.mistakes.find((m) => m.sampleId === "balance-a")!;
    await f.request(`/api/mistakes/${item.id}/classification`, "PUT", {
      revision: 0,
      topic: "balance",
      cause: "concept",
    });
    const p = (
      await f.request<Practice>("/api/practices", "POST", { topic: "balance" })
    ).data;
    await f.close();
    f = await fixture(undefined, file);
    assert.equal(
      (await f.request<Snapshot>("/api/snapshot")).data.activePractice!.id,
      p.id,
    );
    await f.request(`/api/practices/${p.id}/answer`, "POST", { answer: "0" });
    await f.close();
    f = await fixture(undefined, file);
    assert.equal(
      (await f.request<Snapshot>("/api/snapshot")).data.metrics.reviewed,
      1,
    );
    assert.equal(
      (
        await f.request<Practice>(`/api/practices/${p.id}/answer`, "POST", {
          answer: "4",
        })
      ).data.result!.correct,
      false,
    );
  } finally {
    await f.close();
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(tmpdir()) + path.sep));
    assert.ok(path.basename(resolved).startsWith("notebook-test-"));
    rmSync(resolved, { recursive: true, force: true });
  }
});

test("abandoning does not count as review; metrics deduplicate linked mistakes", async () => {
  const f = await fixture();
  try {
    const snap = (await f.request<Snapshot>("/api/samples/import", "POST", {}))
      .data;
    const item = snap.mistakes.find((m) => m.sampleId === "balance-a")!;
    await f.request(`/api/mistakes/${item.id}/classification`, "PUT", {
      revision: 0,
      topic: "balance",
      cause: "concept",
    });
    const abandoned = (
      await f.request<Practice>("/api/practices", "POST", { topic: "balance" })
    ).data;
    await f.request(`/api/practices/${abandoned.id}`, "DELETE", {});
    assert.equal(
      (await f.request<Snapshot>("/api/snapshot")).data.metrics.reviewed,
      0,
    );
    for (const answer of ["4", "3/2"]) {
      const p = (
        await f.request<Practice>("/api/practices", "POST", {
          topic: "balance",
        })
      ).data;
      await f.request(`/api/practices/${p.id}/answer`, "POST", { answer });
    }
    const final = (await f.request<Snapshot>("/api/snapshot")).data;
    assert.equal(final.metrics.reviewed, 2);
    assert.equal(final.topics.find((t) => t.topic === "balance")!.correct, 2);
    assert.equal(final.topics.find((t) => t.topic === "balance")!.attempts, 2);
  } finally {
    await f.close();
  }
});
