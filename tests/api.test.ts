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
    assert.equal(imported.data.metrics.total, 6);
    assert.equal(imported.data.metrics.confirmed, 0);
    assert.equal(
      (await f.request<Snapshot>("/api/samples/import", "POST", {})).data
        .metrics.total,
      6,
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
    assert.equal(snapshot.metrics.reviewRate, 1 / 6);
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
    for (const answer of ["4", "-5"]) {
      const p = (
        await f.request<Practice>("/api/practices", "POST", {
          topic: "balance",
        })
      ).data;
      await f.request(`/api/practices/${p.id}/answer`, "POST", { answer });
    }
    const final = (await f.request<Snapshot>("/api/snapshot")).data;
    assert.equal(final.metrics.reviewed, 1);
    assert.equal(final.topics.find((t) => t.topic === "balance")!.attempts, 2);
  } finally {
    await f.close();
  }
});
