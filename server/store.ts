import { DatabaseSync } from "node:sqlite";
import { protectFeedback } from "./arithmetic-check.js";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import {
  topics,
  type Mistake,
  type Practice,
  type PracticeResult,
  type Snapshot,
  type Topic,
} from "../shared/domain.js";

interface PracticeRow {
  id: string;
  topic: Topic;
  mistake_id: string;
  exercise_id: string;
  payload: string;
  result: string | null;
}
export class Store {
  db: DatabaseSync;
  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db
      .exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS mistakes (id TEXT PRIMARY KEY, sample_id TEXT UNIQUE, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS practices (
        id TEXT PRIMARY KEY, topic TEXT NOT NULL, mistake_id TEXT NOT NULL REFERENCES mistakes(id),
        exercise_id TEXT NOT NULL, payload TEXT NOT NULL, result TEXT
      );
      CREATE TABLE IF NOT EXISTS hidden_samples (id TEXT PRIMARY KEY REFERENCES mistakes(id));
      CREATE VIEW IF NOT EXISTS visible_mistakes AS
        SELECT rowid AS seq, * FROM mistakes WHERE id NOT IN (SELECT id FROM hidden_samples);
      CREATE VIEW IF NOT EXISTS visible_practices AS
        SELECT rowid AS seq, * FROM practices WHERE mistake_id NOT IN (SELECT id FROM hidden_samples);
      CREATE UNIQUE INDEX IF NOT EXISTS one_active_practice ON practices ((1)) WHERE result IS NULL;
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, kind TEXT NOT NULL, entity_id TEXT NOT NULL, created_at TEXT NOT NULL);
    `);
  }
  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  event(kind: string, id: string) {
    this.db
      .prepare("INSERT INTO events VALUES (?, ?, ?, ?)")
      .run(randomUUID(), kind, id, new Date().toISOString());
  }
  all(): Mistake[] {
    const rows = this.db
      .prepare("SELECT payload FROM visible_mistakes ORDER BY seq DESC")
      .all() as unknown as { payload: string }[];
    return rows.map((row) => protectFeedback(JSON.parse(row.payload)));
  }
  get(id: string): Mistake | undefined {
    const row = this.db
      .prepare("SELECT payload FROM visible_mistakes WHERE id=?")
      .get(id) as { payload: string } | undefined;
    return row && protectFeedback(JSON.parse(row.payload));
  }
  insert(mistake: Mistake) {
    this.db
      .prepare("INSERT INTO mistakes VALUES (?, ?, ?)")
      .run(mistake.id, mistake.sampleId, JSON.stringify(mistake));
    this.event("mistake_created", mistake.id);
  }
  save(mistake: Mistake) {
    this.db
      .prepare("UPDATE mistakes SET payload=? WHERE id=?")
      .run(JSON.stringify(mistake), mistake.id);
  }
  practice(id: string): PracticeRow | undefined {
    return this.db
      .prepare("SELECT * FROM visible_practices WHERE id=?")
      .get(id) as unknown as PracticeRow | undefined;
  }
  practiceView(row: PracticeRow): Practice {
    return {
      ...JSON.parse(row.payload),
      completed: row.result !== null,
      result: row.result ? JSON.parse(row.result) : null,
    };
  }
  active(): Practice | null {
    const row = this.db
      .prepare("SELECT * FROM practices WHERE result IS NULL")
      .get() as unknown as PracticeRow | undefined;
    return row ? this.practiceView(row) : null;
  }
  snapshot(aiEnabled: boolean): Snapshot {
    const mistakes = this.all();
    const rows = this.db
      .prepare(
        "SELECT * FROM visible_practices WHERE result IS NOT NULL ORDER BY seq",
      )
      .all() as unknown as PracticeRow[];
    const reviewed = new Set(rows.map((row) => row.mistake_id)).size;
    const custom = mistakes.filter((m) => m.source === "manual");
    const aiAnalyzed = custom.filter(
      (m) =>
        m.analysisSource === "model" &&
        m.diagnosis?.topic &&
        m.diagnosis.cause !== "uncertain",
    ).length;
    return {
      mistakes,
      topics: (Object.keys(topics) as Topic[]).map((topic) => {
        const related = mistakes.filter(
          (m) => m.confirmed && m.topic === topic,
        );
        const attempts = rows.filter((row) => row.topic === topic);
        const results: PracticeResult[] = attempts.map((row) =>
          JSON.parse(row.result!),
        );
        const last = results.at(-1);
        return {
          topic,
          count: related.length,
          causes: Object.fromEntries(
            [...new Set(related.map((m) => m.cause!))].map((cause) => [
              cause,
              related.filter((m) => m.cause === cause).length,
            ]),
          ),
          attempts: results.length,
          recent: results.slice(-3).map((r) => r.correct),
          correct: results.filter((r) => r.correct).length,
          streak: last?.streak ?? 0,
          nextReviewAt: last?.nextReviewAt ?? null,
          lastCorrect: last?.correct ?? null,
        };
      }),
      metrics: {
        total: mistakes.length,
        confirmed: mistakes.filter((m) => m.confirmed).length,
        reviewed,
        reviewRate: mistakes.length ? reviewed / mistakes.length : null,
        pending: mistakes.filter((m) => !m.confirmed).length,
        aiAnalyzed,
        aiCoverage: custom.length ? aiAnalyzed / custom.length : null,
        samplesHidden: !!this.db
          .prepare("SELECT 1 FROM hidden_samples LIMIT 1")
          .get(),
        sampleCount: mistakes.filter((m) => m.source === "sample").length,
      },
      aiEnabled,
      activePractice: this.active(),
    };
  }
  close() {
    this.db.close();
  }
}
