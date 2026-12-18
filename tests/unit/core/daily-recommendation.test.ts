import { describe, expect, it } from "vitest";
import {
  createDailyRecommendation,
  dailyRecommendationId,
  dailyRecommendationSchema,
  transitionDailyRecommendation,
} from "@language-lab/core";

const initial = () =>
  createDailyRecommendation({
    learnerId: "local-training-user",
    localDate: "2026-12-18",
    timeZone: "Europe/London",
    generatedAt: 1_797_590_400_000,
    algorithmVersion: "daily-v1",
    evidenceRefs: [{ source: "profile", id: "profile-local-training-user" }],
  });

describe("daily recommendation domain", () => {
  it("creates a stable learner-and-local-date idempotency key", () => {
    expect(dailyRecommendationId("local-training-user", "2026-12-18")).toBe(
      "daily-recommendation-local-training-user-2026-12-18",
    );
    expect(dailyRecommendationId("another-learner", "2026-12-18")).not.toBe(
      dailyRecommendationId("local-training-user", "2026-12-18"),
    );
  });

  it("validates a versioned initial snapshot and its IANA timezone", () => {
    expect(dailyRecommendationSchema.parse(initial()).status).toBe("generating");
    expect(() => dailyRecommendationSchema.parse({ ...initial(), timeZone: "Mars/Olympus" })).toThrow();
    expect(() => dailyRecommendationSchema.parse({ ...initial(), localDate: "2026-02-30" })).toThrow();
  });

  it("allows only declared lifecycle transitions and increments revisions", () => {
    const ready = transitionDailyRecommendation(initial(), {
      expectedRevision: 0,
      status: "ready",
      patch: {
        originalCourseDraft: { title: "A useful lesson" },
        currentCourseDraft: { title: "A useful lesson" },
      },
    });
    expect(ready.revision).toBe(1);
    expect(ready.status).toBe("ready");

    const modified = transitionDailyRecommendation(ready, {
      expectedRevision: 1,
      status: "modified",
      patch: { currentCourseDraft: { title: "A revised lesson" } },
    });
    expect(modified.userModified).toBe(true);
    expect(modified.revision).toBe(2);

    const started = transitionDailyRecommendation(modified, {
      expectedRevision: 2,
      status: "started",
      patch: { trainingSessionId: "training-session-1" },
    });
    expect(started.status).toBe("started");
    expect(() =>
      transitionDailyRecommendation(started, { expectedRevision: 3, status: "dismissed" }),
    ).toThrow(/Invalid daily recommendation transition/);
  });

  it("rejects stale revisions and terminal-state rewrites", () => {
    const ready = transitionDailyRecommendation(initial(), {
      expectedRevision: 0,
      status: "ready",
    });
    expect(() =>
      transitionDailyRecommendation(ready, { expectedRevision: 0, status: "started" }),
    ).toThrow(/revision conflict/);
    const dismissed = transitionDailyRecommendation(ready, {
      expectedRevision: 1,
      status: "dismissed",
      patch: { dismissedAt: 1_797_590_401_000 },
    });
    expect(() =>
      transitionDailyRecommendation(dismissed, { expectedRevision: 2, status: "generating" }),
    ).toThrow(/Invalid daily recommendation transition/);
  });

  it("requires terminal timestamps and explicit user modification", () => {
    expect(() =>
      dailyRecommendationSchema.parse({ ...initial(), status: "completed" }),
    ).toThrow();
    expect(() =>
      dailyRecommendationSchema.parse({ ...initial(), status: "modified", userModified: false }),
    ).toThrow();
  });
});
