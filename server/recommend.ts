import type { Exercise } from "./content.js";

import { causes, type Cause } from "../shared/domain.js";

// Stable IDs, not array positions: basic, sign change, transfer, guided.
const roles = {
  balance: ["b1", "b2", "b3", "b4"],
  transposition: ["t1", "t2", "t3", "t4"],
  distribution: ["d1", "d2", "d3", "d4"],
  denominator: ["f1", "f2", "f3", "f4"],
};
export function selectReview(
  bank: Exercise[],
  last?: { id: string; correct: boolean },
  cause: Cause = "uncertain",
  previous?: string,
) {
  const [basic, sign, transfer, guided] = roles[bank[0].topic];
  const choices = {
    concept: [basic, guided, sign],
    procedure: [guided, basic, sign],
    arithmetic:
      bank[0].topic === "transposition"
        ? [basic, sign, guided]
        : [sign, basic, guided],
    uncertain: [basic, sign, guided],
  };
  const preferred = choices[cause];
  const available = (id: string) => id !== last?.id && id !== previous;
  const probe =
    cause === "procedure" &&
    available(guided) &&
    bank.find((e) => e.id === guided)?.checkpoint;
  const challenge = !probe && last?.correct && available(transfer);
  const id = probe ? guided : challenge ? transfer : preferred.find(available);
  const exercise = bank.find((e) => e.id === id);
  if (!exercise) throw new Error("Incomplete practice bank");
  const why =
    cause === "uncertain"
      ? "错因暂未确定。"
      : "这次练习针对「" + causes[cause] + "」。";
  const step = probe
    ? "先看常数项有没有漏乘，再解出 x。"
    : challenge
      ? "上次答对了，试试变式。"
      : id === guided
        ? "跟着提示把第一步写全。"
        : id === sign
          ? "这次重点核对负号或减号。"
          : "从基础等式开始，核对每一步。";
  return {
    exercise,
    checkpoint: probe || undefined,
    reason:
      why + (last?.correct === false ? "上次没答对，换一道巩固。" : "") + step,
  };
}
