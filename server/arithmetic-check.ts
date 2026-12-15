import type { Mistake } from "../shared/domain.js";
import { rational } from "./math.js";

type Fraction = [bigint, bigint];
const number = /^[+-]?\d{1,12}(?:\.\d{1,8})?$/;
function literal(raw: string): Fraction | null {
  const s = raw.trim();
  const value =
    s.startsWith("(") && s.endsWith(")") ? s.slice(1, -1).trim() : s;
  return number.test(value) ? rational(value) : null;
}

// One binary operation only. Never evaluate arbitrary student expressions.
function calculate(raw: string): Fraction | null {
  const value = raw.trim();
  for (let i = 1; i < value.length; i++) {
    const op = value[i];
    if (!"+-*/".includes(op)) continue;
    const a = literal(value.slice(0, i)),
      b = literal(value.slice(i + 1));
    if (!a || !b) continue;
    const [p, q] = a,
      [r, s] = b;
    if (op === "*") return [p * r, q * s];
    if (op === "/") return r === 0n ? null : [p * s, q * r];
    return [p * s + (op === "+" ? 1n : -1n) * r * q, q * s];
  }
  return null;
}

function normalize(line: string) {
  // Avoid normalizing superscripts such as 2² into 22.
  return line
    .replace(/[０-９＋－＊／＝（）．ｘＸ]/g, (c) => c.normalize("NFKC"))
    .replace(/−/g, "-")
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .trim();
}

export function inconsistentStep(work: string): string | null {
  const lines = work.split(/\r?\n/).map(normalize);
  for (const [i, line] of lines.entries()) {
    if (line.length > 100) continue;
    const assignment = /^x\s*=/i.test(line);
    const parts = line.replace(/^x\s*=/i, "").split("=");
    let right = parts[1],
      location = "第 " + (i + 1) + " 行";
    if (parts.length === 1 && assignment) {
      const next = lines[i + 1];
      if (!next || !/^x\s*=/i.test(next)) continue;
      right = next.replace(/^x\s*=/i, "");
      location = "第 " + (i + 1) + "、" + (i + 2) + " 行";
    } else if (parts.length !== 2) continue;
    const left = calculate(parts[0]);
    const result = literal(right) ?? calculate(right);
    if (left && result && left[0] * result[1] !== result[0] * left[1])
      return location;
  }
  return null;
}

export function protectFeedback(item: Mistake): Mistake {
  if (item.analysisSource !== "model" || item.diagnosis?.cause !== "uncertain")
    return item;
  const location = inconsistentStep(item.work);
  if (!location) return item;
  return {
    ...item,
    analysisSource: "local",
    diagnosis: {
      topic: null,
      cause: "uncertain",
      evidence: "",
      explanation: location + " 的数值不一致。模型未能定位错因，请先核对这里。",
      question: "重新算一遍，结果和你写下的一样吗？",
    },
  };
}
