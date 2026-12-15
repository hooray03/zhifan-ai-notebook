import test from "node:test";
import assert from "node:assert/strict";
import { inconsistentStep } from "../server/arithmetic-check.js";

test("numeric contradictions identify the lines involved", () => {
  assert.equal(inconsistentStep("3x=21\nx=21/3\nx=6"), "第 2、3 行");
  for (const s of ["3×4=11", "x=2+7=10", "12−4=7", "0.1+0.2=0.4", "1/2=3/4"])
    assert.equal(inconsistentStep(s), "第 1 行", s);
  for (const s of ["x = 30/(-6)\r\nx=5", "ｘ＝２１÷３\nｘ＝６"])
    assert.equal(inconsistentStep(s), "第 1、2 行", s);
});

test("equivalent decimal, fraction and signed computations never trigger", () => {
  for (const s of [
    "0.1+0.2=0.3",
    "x=21/3\nx=7",
    "x=1/2\nx=2/4",
    "-3×(-2)=6",
    "3/-2=-1.5",
    "2-(-1)=3",
  ])
    assert.equal(inconsistentStep(s), null, s);
});

test("skip unsupported or ambiguous expressions rather than guessing", () => {
  for (const s of [
    "x=6",
    "x=21/3\n重新开始\nx=6",
    "1 2+5=3",
    "2²+1=4",
    "x=1/0\nx=4",
    "1+2*3=12",
    "2x=8\nx=5",
    "x=2/3\nx≈0.67",
    "3×4=11？",
    "2+3=5=6",
    "x=2+3\ny=7",
  ])
    assert.equal(inconsistentStep(s), null, s);
});
