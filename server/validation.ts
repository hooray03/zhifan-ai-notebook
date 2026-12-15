import { z } from "zod";
import type { Diagnosis } from "../shared/domain.js";

export const topicSchema = z.enum([
  "balance",
  "transposition",
  "distribution",
  "denominator",
]);
export const causeSchema = z.enum([
  "concept",
  "procedure",
  "arithmetic",
  "uncertain",
]);
export const diagnosisSchema: z.ZodType<Diagnosis> = z
  .object({
    topic: topicSchema.nullable(),
    cause: causeSchema,
    evidence: z.string().max(400),
    explanation: z.string().trim().min(1).max(600),
    question: z.string().trim().min(1).max(200),
  })
  .strict();
