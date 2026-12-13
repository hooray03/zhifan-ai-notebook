export const topics = {
  balance: {
    label: "等式的基本性质",
    note: "等号两边，做同样的运算",
    order: 1,
  },
  transposition: {
    label: "移项与符号",
    note: "换到等号另一边，符号怎么变？",
    order: 2,
  },
  distribution: { label: "去括号", note: "括号外的数，要乘到每一项", order: 3 },
  denominator: { label: "去分母", note: "每一项都要乘最小公倍数", order: 4 },
} as const;
export const causes = {
  concept: "规则理解待巩固",
  procedure: "步骤使用不完整",
  arithmetic: "计算或符号偏差",
  uncertain: "证据不足，暂不归因",
} as const;
export type Topic = keyof typeof topics;
export type Cause = keyof typeof causes;
export interface Diagnosis {
  topic: Topic | null;
  cause: Cause;
  evidence: string;
  explanation: string;
  question: string;
}
export interface Mistake {
  id: string;
  problem: string;
  work: string;
  sampleId: string | null;
  source: "sample" | "manual";
  diagnosis: Diagnosis | null;
  analysisSource: "curated" | "model" | null;
  analysisMs: number | null;
  analysisError: string | null;
  topic: Topic | null;
  cause: Cause | null;
  confirmed: boolean;
  revision: number;
  createdAt: string;
}
export interface TopicSummary {
  topic: Topic;
  count: number;
  causes: Partial<Record<Cause, number>>;
  attempts: number;
  correct: number;
  streak: number;
  nextReviewAt: string | null;
  lastCorrect: boolean | null;
}
export interface Practice {
  id: string;
  topic: Topic;
  question: string;
  reason: string;
  createdAt: string;
  completed: boolean;
  result: PracticeResult | null;
}
export interface PracticeResult {
  correct: boolean;
  answer: string;
  explanation: string;
  submitted: string;
  nextReviewAt: string;
  streak: number;
}
export interface Snapshot {
  mistakes: Mistake[];
  topics: TopicSummary[];
  metrics: {
    total: number;
    confirmed: number;
    reviewed: number;
    reviewRate: number | null;
    pending: number;
    aiAnalyzed: number;
    aiCoverage: number | null;
    sampleCount: number;
  };
  aiEnabled: boolean;
  activePractice: Practice | null;
}
