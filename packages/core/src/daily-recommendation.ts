import { z } from "zod";

const timestamp = z.number().int().nonnegative().max(8_640_000_000_000_000);
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const evidenceRefSchema = z.strictObject({
  source: z.enum(["profile", "knowledge", "error", "episode", "et"]),
  id: z.string().trim().min(1).max(240),
  observedAt: timestamp.optional(),
});

export const dailyRecommendationStatusSchema = z.enum([
  "generating",
  "ready",
  "modified",
  "started",
  "completed",
  "dismissed",
  "failed",
]);

/**
 * A durable, learner-scoped recommendation snapshot.
 *
 * Course drafts and evidence references are opaque JSON at this boundary.
 * The Course Designer and Memory packages remain responsible for validating
 * their own payloads before they are attached to this aggregate.
 */
export const dailyRecommendationSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    id: z.string().trim().min(1).max(300),
    learnerId: z.string().trim().min(1).max(200),
    localDate,
    timeZone: z.string().trim().min(1).max(100),
    generatedAt: timestamp,
    revision: z.number().int().nonnegative(),
    status: dailyRecommendationStatusSchema,
    algorithmVersion: z.string().trim().min(1).max(80),
    evidenceRefs: z.array(evidenceRefSchema).max(100),
    originalCourseDraft: z.record(z.string(), z.unknown()).optional(),
    currentCourseDraft: z.record(z.string(), z.unknown()).optional(),
    userModified: z.boolean(),
    trainingSessionId: z.string().trim().min(1).max(240).optional(),
    completedAt: timestamp.optional(),
    dismissedAt: timestamp.optional(),
  })
  .superRefine((value, ctx) => {
    const parsedDate = new Date(`${value.localDate}T00:00:00.000Z`);
    if (
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== value.localDate
    ) {
      ctx.addIssue({ code: "custom", path: ["localDate"], message: "Invalid local calendar date" });
    }
    try {
      new Intl.DateTimeFormat("en", { timeZone: value.timeZone });
    } catch {
      ctx.addIssue({ code: "custom", path: ["timeZone"], message: "Invalid IANA time zone" });
    }
    if (value.status === "modified" && !value.userModified) {
      ctx.addIssue({ code: "custom", path: ["userModified"], message: "Modified status requires user modification" });
    }
    if (value.status === "completed" && value.completedAt === undefined) {
      ctx.addIssue({ code: "custom", path: ["completedAt"], message: "Completed recommendation requires completion time" });
    }
    if (value.status === "dismissed" && value.dismissedAt === undefined) {
      ctx.addIssue({ code: "custom", path: ["dismissedAt"], message: "Dismissed recommendation requires dismissal time" });
    }
  });

export type DailyRecommendation = z.infer<typeof dailyRecommendationSchema>;
export type DailyRecommendationStatus = z.infer<typeof dailyRecommendationStatusSchema>;

export function dailyRecommendationId(learnerId: string, date: string): string {
  const learner = z.string().trim().min(1).max(200).parse(learnerId);
  const day = localDate.parse(date);
  return `daily-recommendation-${encodeURIComponent(learner)}-${day}`;
}

export function createDailyRecommendation(input: {
  learnerId: string;
  localDate: string;
  timeZone: string;
  generatedAt: number;
  algorithmVersion: string;
  evidenceRefs?: DailyRecommendation["evidenceRefs"];
}): DailyRecommendation {
  return dailyRecommendationSchema.parse({
    schemaVersion: 1,
    id: dailyRecommendationId(input.learnerId, input.localDate),
    learnerId: input.learnerId,
    localDate: input.localDate,
    timeZone: input.timeZone,
    generatedAt: input.generatedAt,
    revision: 0,
    status: "generating",
    algorithmVersion: input.algorithmVersion,
    evidenceRefs: input.evidenceRefs ?? [],
    userModified: false,
  });
}

const allowedTransitions: Readonly<Record<DailyRecommendationStatus, readonly DailyRecommendationStatus[]>> = {
  generating: ["ready", "failed"],
  ready: ["modified", "started", "dismissed", "failed"],
  modified: ["modified", "started", "dismissed", "failed"],
  started: ["completed"],
  completed: [],
  dismissed: [],
  failed: ["generating"],
};

type RecommendationPatch = Partial<
  Pick<
    DailyRecommendation,
    | "evidenceRefs"
    | "originalCourseDraft"
    | "currentCourseDraft"
    | "trainingSessionId"
    | "completedAt"
    | "dismissedAt"
    | "algorithmVersion"
  >
>;

export function transitionDailyRecommendation(
  current: DailyRecommendation,
  input: {
    expectedRevision: number;
    status: DailyRecommendationStatus;
    patch?: RecommendationPatch;
  },
): DailyRecommendation {
  const parsed = dailyRecommendationSchema.parse(current);
  if (parsed.revision !== input.expectedRevision) {
    throw new Error("Daily recommendation revision conflict");
  }
  if (!allowedTransitions[parsed.status].includes(input.status)) {
    throw new Error(`Invalid daily recommendation transition: ${parsed.status} -> ${input.status}`);
  }
  const next = {
    ...parsed,
    ...input.patch,
    status: input.status,
    revision: parsed.revision + 1,
    userModified: parsed.userModified || input.status === "modified",
  };
  return dailyRecommendationSchema.parse(next);
}
