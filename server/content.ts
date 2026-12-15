import type { Diagnosis, Topic } from "../shared/domain.js";

export interface Sample {
  id: string;
  title: string;
  problem: string;
  work: string;
  diagnosis: Diagnosis;
}
export const samples: Sample[] = [
  {
    id: "sign-a",
    title: "移项后忘了变号",
    problem: "解方程：3x + 5 = 17。",
    work: "3x = 17 + 5\n3x = 22\nx = 22/3",
    diagnosis: {
      topic: "transposition",
      cause: "arithmetic",
      evidence: "3x = 17 + 5",
      explanation:
        "从原式到这一行，左边减去了 5，右边却加了 5。需要核对移项时的符号；仅凭这一题，不能断定是粗心还是规则没理解。",
      question: "如果等号两边同时减去 5，右边会是什么？",
    },
  },
  {
    id: "sign-b",
    title: "减数移项仍写减号",
    problem: "解方程：4x - 7 = 9。",
    work: "4x = 9 - 7\nx = 1/2",
    diagnosis: {
      topic: "transposition",
      cause: "arithmetic",
      evidence: "4x = 9 - 7",
      explanation:
        "要消去左边的 -7，需要两边都加 7，而不是右边减 7。两道相似错误只提示值得复习，不等同于能力诊断。",
      question: "左边加 7 后，为了保持相等，右边应该怎样操作？",
    },
  },
  {
    id: "bracket-a",
    title: "括号只乘了第一项",
    problem: "解方程：2(x + 3) = 14。",
    work: "2x + 3 = 14\n2x = 11\nx = 11/2",
    diagnosis: {
      topic: "distribution",
      cause: "procedure",
      evidence: "2x + 3 = 14",
      explanation:
        "去括号时，2 既要乘 x，也要乘 3。当前步骤没有对常数项进行乘法。",
      question: "把 2(x+3) 看作两个 (x+3) 相加，你会得到什么？",
    },
  },
  {
    id: "denominator-a",
    title: "去分母漏乘常数",
    problem: "解方程：x/2 + 1 = 4。",
    work: "x + 1 = 8\nx = 7",
    diagnosis: {
      topic: "denominator",
      cause: "procedure",
      evidence: "x + 1 = 8",
      explanation: "两边乘 2 时，左边的 1 也应乘 2。不能只处理带分母的项。",
      question: "把左边整体乘 2，常数项会变成几？",
    },
  },
  {
    id: "balance-a",
    title: "只给一边做除法",
    problem: "解方程：5x = 20。",
    work: "只要左边除以 5，右边不用变。\nx = 20",
    diagnosis: {
      topic: "balance",
      cause: "concept",
      evidence: "只要左边除以 5，右边不用变。",
      explanation:
        "左边除以 5 后，右边也要除以 5。这是等式性质的一个待确认线索，并非对学生能力的定论。",
      question: "把结果代回 5x=20，两边相等吗？",
    },
  },
  {
    id: "uncertain-a",
    title: "只有最终答案，不足以归因",
    problem: "解方程：2x + 3 = 11。",
    work: "x = 7",
    diagnosis: {
      topic: null,
      cause: "uncertain",
      evidence: "",
      explanation:
        "只有最终答案，无法区分移项、除法或抄写问题。先补充第一步，不直接贴“粗心”标签。",
      question: "请补充你从 2x+3=11 到下一行的计算。",
    },
  },
];

export interface Exercise {
  checkpoint?: { prompt: string; answer: string };
  id: string;
  topic: Topic;
  question: string;
  answer: string;
  explanation: string;
}
export const exercises: Exercise[] = [
  {
    id: "b1",
    topic: "balance",
    question: "解方程：6x = 24。",
    answer: "4",
    explanation: "两边同时除以 6，x = 4。代回：6 × 4 = 24。",
  },
  {
    id: "b2",
    topic: "balance",
    question: "解方程：-3x = 15。",
    answer: "-5",
    explanation: "两边同时除以 -3，x = -5。代回：(-3) × (-5) = 15。",
  },
  {
    id: "b3",
    topic: "balance",
    question: "解方程：4x = 6。",
    answer: "3/2",
    explanation: "两边同时除以 4，x = 6/4 = 3/2，也可以写成 1.5。",
  },
  {
    id: "t1",
    topic: "transposition",
    question: "解方程：4x + 3 = 23。",
    answer: "5",
    explanation: "两边减 3，得 4x = 20；两边除以 4，得 x = 5。",
  },
  {
    id: "t2",
    topic: "transposition",
    question: "解方程：3x - 5 = 7。",
    answer: "4",
    explanation: "两边加 5，得 3x = 12；两边除以 3，得 x = 4。",
  },
  {
    id: "t3",
    topic: "transposition",
    question: "解方程：2x + 5 = 2。",
    answer: "-3/2",
    explanation: "两边减 5，得 2x = -3；两边除以 2，得 x = -3/2。",
  },
  {
    id: "d1",
    topic: "distribution",
    question: "解方程：3(x + 2) = 21。",
    answer: "5",
    explanation: "展开得 3x + 6 = 21，所以 3x = 15，x = 5。常数 2 也要乘 3。",
  },
  {
    id: "d2",
    topic: "distribution",
    question: "解方程：2(x - 4) = 6。",
    answer: "7",
    explanation: "展开得 2x - 8 = 6，所以 2x = 14，x = 7。",
  },
  {
    id: "d3",
    topic: "distribution",
    question: "解方程：-2(x + 1) = 4。",
    answer: "-3",
    explanation: "展开得 -2x - 2 = 4，所以 -2x = 6，x = -3。",
  },
  {
    id: "f1",
    topic: "denominator",
    question: "解方程：x/3 + 2 = 5。",
    answer: "9",
    explanation: "两边各项都乘 3，得 x + 6 = 15，所以 x = 9。",
  },
  {
    id: "f2",
    topic: "denominator",
    question: "解方程：x/4 - 1 = 2。",
    answer: "12",
    explanation: "两边各项都乘 4，得 x - 4 = 8，所以 x = 12。",
  },
  {
    id: "f3",
    topic: "denominator",
    question: "解方程：(x + 1)/2 = 3。",
    answer: "5",
    explanation: "两边乘 2，得 x + 1 = 6，所以 x = 5。分子整体保留。",
  },
  {
    id: "b4",
    topic: "balance",
    question: "解方程：7x = 42。先写出等号两边同时除以 7 的一步。",
    answer: "6",
    explanation: "7x ÷ 7 = 42 ÷ 7，因此 x = 6。不要只除左边。",
  },
  {
    id: "t4",
    topic: "transposition",
    question: "解方程：5x - 6 = 9。先在等号两边同时加 6。",
    answer: "3",
    explanation: "5x - 6 + 6 = 9 + 6，得到 5x = 15，所以 x = 3。",
  },
  {
    id: "d4",
    checkpoint: { prompt: "去括号后：4x + □ = 20", answer: "12" },
    topic: "distribution",
    question: "解方程：4(x + 3) = 20。先写出 4 和括号内两项分别相乘的结果。",
    answer: "2",
    explanation: "4x + 12 = 20，4x = 8，所以 x = 2。",
  },
  {
    id: "f4",
    checkpoint: { prompt: "去分母后：x + □ = 35", answer: "15" },
    topic: "denominator",
    question: "解方程：x/5 + 3 = 7。先把等式两边的每一项都乘 5。",
    answer: "20",
    explanation: "x + 15 = 35，得到 x = 20。常数项 3 也要乘 5。",
  },
];
