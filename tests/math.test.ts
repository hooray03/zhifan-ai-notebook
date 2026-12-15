import test from "node:test";
import assert from "node:assert/strict";
import { nextReview, rational, sameAnswer } from "../server/math.js";
import { exercises } from "../server/content.js";

test("numeric checker accepts equivalent rationals without eval", () => {
  for (const answer of ["1.5", "3/2", "6/4", "x=1.5", "ｘ＝１.５", "-3/-2"])
    assert.equal(sameAnswer(answer, "3/2"), true, answer);
  assert.equal(sameAnswer("-1.5", "3/2"), false);
  assert.equal(sameAnswer(" x = 3 / 2 ", "1.5"), true);
  assert.equal(sameAnswer("1 2", "12"), null);
  assert.equal(sameAnswer("0", "0/5"), true);
  assert.equal(sameAnswer("1.50000001", "3/2"), false);
});
test("invalid input is not graded as incorrect", () => {
  for (const answer of [
    "",
    "1/0",
    "1+2",
    "NaN",
    "Infinity",
    "1/2/3",
    "alert(1)",
    "1e5",
    "9".repeat(41),
  ])
    assert.equal(rational(answer), null, answer);
});
test("review intervals are explicit rules, not mastery scores", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  assert.equal(
    nextReview(false, 5, now).nextReviewAt,
    "2026-01-01T00:10:00.000Z",
  );
  assert.equal(nextReview(false, 5, now).streak, 0);
  assert.equal(
    nextReview(true, 0, now).nextReviewAt,
    "2026-01-02T00:00:00.000Z",
  );
  assert.equal(
    nextReview(true, 1, now).nextReviewAt,
    "2026-01-04T00:00:00.000Z",
  );
  assert.equal(
    nextReview(true, 9, now).nextReviewAt,
    "2026-01-08T00:00:00.000Z",
  );
});
test("all fixed exercise answers satisfy independently expressed equations", () => {
  const equations: Record<string, (x: number) => number> = {
    b1: (x) => 6 * x - 24,
    b2: (x) => -3 * x - 15,
    b3: (x) => 4 * x - 6,
    t1: (x) => 4 * x + 3 - 23,
    t2: (x) => 3 * x - 5 - 7,
    t3: (x) => 2 * x + 5 - 2,
    d1: (x) => 3 * (x + 2) - 21,
    d2: (x) => 2 * (x - 4) - 6,
    d3: (x) => -2 * (x + 1) - 4,
    f1: (x) => x / 3 + 2 - 5,
    f2: (x) => x / 4 - 1 - 2,
    f3: (x) => (x + 1) / 2 - 3,
    b4: (x) => 7 * x - 42,
    t4: (x) => 5 * x - 6 - 9,
    d4: (x) => 4 * (x + 3) - 20,
    f4: (x) => x / 5 + 3 - 7,
  };
  assert.deepEqual(
    exercises.map((e) => e.id).sort(),
    Object.keys(equations).sort(),
  );
  for (const e of exercises) {
    const r = rational(e.answer)!;
    assert.equal(equations[e.id](Number(r[0]) / Number(r[1])), 0, e.id);
  }
});
