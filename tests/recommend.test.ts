import test from "node:test";
import assert from "node:assert/strict";
import { exercises } from "../server/content.js";
import { selectReview } from "../server/recommend.js";
import { topics } from "../shared/domain.js";

test("confirmed cause selects scaffolding; two recent submissions are excluded", () => {
  for (const topic of Object.keys(topics)) {
    const bank = exercises.filter((e) => e.topic === topic);
    assert.match(selectReview(bank, undefined, "procedure").exercise.id, /4$/);
    assert.match(selectReview(bank, undefined, "concept").exercise.id, /1$/);
    for (const correct of [true, false]) {
      const ids: string[] = [];
      for (let i = 0; i < 8; i++) {
        const next = selectReview(
          bank,
          i ? { id: ids[0], correct } : undefined,
          "procedure",
          ids[1],
        );
        assert.ok(!ids.slice(0, 2).includes(next.exercise.id));
        ids.unshift(next.exercise.id);
      }
    }
  }
});

test("same topic and first question, different answers change the next exercise", () => {
  for (const topic of Object.keys(topics)) {
    const bank = exercises.filter((e) => e.topic === topic);
    const first = selectReview(bank).exercise;
    const retry = selectReview(bank, { id: first.id, correct: false });
    const transfer = selectReview(bank, { id: first.id, correct: true });
    assert.equal(retry.exercise.id, bank[1].id);
    assert.equal(transfer.exercise.id, bank[2].id);
    assert.notEqual(retry.reason, transfer.reason);
    for (const item of bank)
      for (const correct of [true, false]) {
        assert.notEqual(
          selectReview(bank, { id: item.id, correct }).exercise.id,
          item.id,
        );
      }
  }
});
