import { describe, expect, it } from "vitest";
import { createRepositories } from "@language-lab/database";
import { createDailyRecommendation, transitionDailyRecommendation } from "@language-lab/core";
import { createNativeTestDatabase, nativeSqliteAvailable } from "./native-sqlite";

describe.skipIf(!nativeSqliteAvailable)("daily recommendation persistence on SQLite", () => {
  it("creates one immutable daily record and returns the winner on duplicate creation", async () => {
    const sqlite = createNativeTestDatabase();
    try {
      const repos = createRepositories(sqlite.db);
      await repos.users.ensureLocalLearner();
      const initial = createDailyRecommendation({
        learnerId: "local-training-user",
        localDate: "2026-12-18",
        timeZone: "Europe/London",
        generatedAt: 1_797_590_400_000,
        algorithmVersion: "daily-v1",
      });
      const first = await repos.learningEvents.createDailyRecommendation({
        id: initial.id,
        userId: initial.learnerId,
        localDate: initial.localDate,
        payload: initial,
      });
      const duplicate = await repos.learningEvents.createDailyRecommendation({
        id: initial.id,
        userId: initial.learnerId,
        localDate: initial.localDate,
        payload: { ...initial, algorithmVersion: "should-not-overwrite" },
      });
      expect(duplicate.payload).toBe(first.payload);
      expect(sqlite.sql.prepare("SELECT COUNT(*) AS count FROM learning_events WHERE type = 'daily_recommendation'").get()).toEqual({ count: 1 });
    } finally {
      sqlite.close();
    }
  });

  it("uses an atomic revision compare-and-swap to reject stale concurrent writes", async () => {
    const sqlite = createNativeTestDatabase();
    try {
      const repos = createRepositories(sqlite.db);
      await repos.users.ensureLocalLearner();
      const initial = createDailyRecommendation({
        learnerId: "local-training-user",
        localDate: "2026-12-18",
        timeZone: "Europe/London",
        generatedAt: 1_797_590_400_000,
        algorithmVersion: "daily-v1",
      });
      await repos.learningEvents.createDailyRecommendation({
        id: initial.id, userId: initial.learnerId, localDate: initial.localDate, payload: initial,
      });
      const ready = transitionDailyRecommendation(initial, {
        expectedRevision: 0,
        status: "ready",
        patch: { originalCourseDraft: { title: "Original" }, currentCourseDraft: { title: "Original" } },
      });
      const saved = await repos.learningEvents.updateDailyRecommendation({
        id: ready.id, userId: ready.learnerId, expectedRevision: 0, payload: ready,
      });
      expect(JSON.parse(saved.payload).revision).toBe(1);

      const stale = transitionDailyRecommendation(initial, {
        expectedRevision: 0, status: "failed",
      });
      await expect(repos.learningEvents.updateDailyRecommendation({
        id: stale.id, userId: stale.learnerId, expectedRevision: 0, payload: stale,
      })).rejects.toThrow(/revision conflict/);
      const current = await repos.learningEvents.findDailyRecommendation(initial.id, initial.learnerId);
      expect(JSON.parse(current!.payload)).toEqual(ready);
    } finally {
      sqlite.close();
    }
  });

  it("does not expose a recommendation to another learner", async () => {
    const sqlite = createNativeTestDatabase();
    try {
      const repos = createRepositories(sqlite.db);
      await repos.users.ensureLocalLearner();
      await repos.users.create({ id: "other-learner", displayName: "Other learner" });
      const initial = createDailyRecommendation({
        learnerId: "local-training-user",
        localDate: "2026-12-18",
        timeZone: "Europe/London",
        generatedAt: 1_797_590_400_000,
        algorithmVersion: "daily-v1",
      });
      await repos.learningEvents.createDailyRecommendation({
        id: initial.id, userId: initial.learnerId, localDate: initial.localDate, payload: initial,
      });
      expect(await repos.learningEvents.findDailyRecommendation(initial.id, "other-learner")).toBeNull();
    } finally {
      sqlite.close();
    }
  });
});
