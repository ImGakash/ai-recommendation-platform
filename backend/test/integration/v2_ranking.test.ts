import { createHash, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../../src/app";
import prisma from "../../src/lib/prisma";
import { resetRateLimits } from "../../src/middleware/rateLimit";
import { computeDwellMultiplier, computeDecayFactor } from "../../src/utils/scoring";
import { applyDiversity } from "../../src/services/recommendation.service";
import { parseTenantSettings } from "../../src/services/tenantSettings.service";

function sha256(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

describe("V2 Ranking & Behavioral Intelligence (8.1 - 8.5)", () => {
  const suffix = randomUUID().slice(0, 8);
  const apiKey = `ak_test_v2_${suffix}`;
  let tenantId = "";

  beforeAll(async () => {
    resetRateLimits();
    const tenant = await prisma.tenant.create({
      data: { name: `V2 Tenant ${suffix}`, apiKeyHash: sha256(apiKey) },
    });
    tenantId = tenant.id;
  });

  afterAll(async () => {
    if (tenantId) {
      await prisma.embeddingJob.deleteMany({ where: { tenantId } });
      await prisma.entityEmbedding.deleteMany({ where: { tenantId } });
      await prisma.userSemanticProfile.deleteMany({ where: { tenantId } });
      await prisma.recommendationLog.deleteMany({ where: { tenantId } });
      await prisma.event.deleteMany({ where: { tenantId } });
      await prisma.profile.deleteMany({ where: { tenantId } });
      await prisma.entity.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    await prisma.$disconnect();
  });

  it("supports tenant-configurable event weights, half-life, and ranking weights", async () => {
    const putRes = await request(app)
      .put("/tenant/settings")
      .set("x-api-key", apiKey)
      .send({
        halfLifeDays: 7,
        eventWeights: { view: 2, purchase: 20 },
        rankingWeights: { affinity: 0.6, popularity: 0.2, freshness: 0.1, metadataMatch: 0.1 },
      });

    expect(putRes.status).toBe(200);
    expect(putRes.body.data.halfLifeDays).toBe(7);
    expect(putRes.body.data.eventWeights.view).toBe(2);
    expect(putRes.body.data.eventWeights.purchase).toBe(20);
    expect(putRes.body.data.rankingWeights.affinity).toBeCloseTo(0.6, 5);
  });

  it("applies bounded dwell weighting and lazy exponential decay on write", async () => {
    expect(computeDwellMultiplier(undefined)).toBe(1);
    expect(computeDwellMultiplier(0)).toBe(0.5);
    expect(computeDwellMultiplier(10000)).toBe(3);

    // Seed an older decayed profile row (7 days ago, matching halfLifeDays = 7 -> halves to 5.0)
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    await prisma.profile.create({
      data: {
        tenantId,
        userId: "decay_u",
        category: "devops",
        score: 10,
        eventCount: 1,
        lastEventAt: sevenDaysAgo,
        decayedAt: sevenDaysAgo,
      },
    });

    // Track a view (weight = 2 for this tenant) with dwellSeconds = 10 -> log(2) = 0.6931
    const evRes = await request(app)
      .post("/events")
      .set("x-api-key", apiKey)
      .send({
        userId: "decay_u",
        eventType: "view",
        entityId: "docker-1",
        category: "devops",
        dwellSeconds: 10,
      });
    expect(evRes.status).toBe(201);

    const prof = await prisma.profile.findUnique({
      where: {
        tenantId_userId_category: { tenantId, userId: "decay_u", category: "devops" },
      },
    });
    const expected = 10 * 0.5 + 2 * Math.log(2);
    expect(prof?.score).toBeCloseTo(expected, 2);
    expect(prof?.eventCount).toBe(2);
  });

  it("ranks candidates with explanations, logs served items, and enforces category diversity", async () => {
    await request(app)
      .post("/entities/bulk")
      .set("x-api-key", apiKey)
      .send({
        entities: [
          { entityId: "d1", title: "DevOps 1", category: "devops", metadata: { level: "pro" } },
          { entityId: "d2", title: "DevOps 2", category: "devops", metadata: { level: "pro" } },
          { entityId: "d3", title: "DevOps 3", category: "devops", metadata: { level: "pro" } },
          { entityId: "d4", title: "DevOps 4", category: "devops", metadata: { level: "pro" } },
          { entityId: "f1", title: "Frontend 1", category: "frontend" },
          { entityId: "f2", title: "Frontend 2", category: "frontend" },
          { entityId: "b1", title: "Backend 1", category: "backend" },
          { entityId: "b2", title: "Backend 2", category: "backend" },
        ],
      });

    await request(app)
      .post("/events")
      .set("x-api-key", apiKey)
      .send({
        userId: "rank_u",
        eventType: "purchase",
        entityId: "d1",
        category: "devops",
        metadata: { level: "pro" },
      });

    const recRes = await request(app)
      .get("/recommendations/rank_u?limit=6")
      .set("x-api-key", apiKey);

    expect(recRes.status).toBe(200);
    expect(recRes.body.data.source).toBe("catalog");
    const items = recRes.body.data.items;
    expect(items.length).toBe(6);

    // Purchased item d1 excluded
    expect(items.some((i: { entityId: string }) => i.entityId === "d1")).toBe(false);

    // Diversity: ceil(6 / 3) = 2 max per category
    const counts = new Map<string, number>();
    for (const item of items) {
      counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
      expect(typeof item.score).toBe("number");
      expect(Array.isArray(item.reasons)).toBe(true);
      expect(item.reasons.length).toBeGreaterThanOrEqual(4);
    }
    for (const count of counts.values()) {
      expect(count).toBeLessThanOrEqual(2);
    }

    // RecommendationLog rows persisted
    const logs = await prisma.recommendationLog.findMany({
      where: { tenantId, userId: "rank_u" },
      orderBy: { rank: "asc" },
    });
    expect(logs).toHaveLength(6);
    expect(logs[0]?.rank).toBe(1);

    // Direct unit check on applyDiversity
    const synthetic = Array.from({ length: 5 }, (_, i) => ({
      id: `${i}`,
      entityId: `e${i}`,
      title: `T${i}`,
      category: "same",
      score: 1 - i * 0.1,
      reasons: [],
      metadata: null,
    }));
    expect(applyDiversity(synthetic, 6)).toHaveLength(2);
  });

  it("serves tenant popular items on cold start and records surface in RecommendationLog", async () => {
    const coldRes = await request(app)
      .get("/recommendations/brand_new_v2_user?limit=4&surface=home")
      .set("x-api-key", apiKey);

    expect(coldRes.status).toBe(200);
    expect(coldRes.body.data.source).toBe("cold_start");
    expect(coldRes.body.data.items.length).toBe(4);
    expect(Array.isArray(coldRes.body.data.items[0].reasons)).toBe(true);

    const logs = await prisma.recommendationLog.findMany({
      where: { tenantId, userId: "brand_new_v2_user" },
      orderBy: { rank: "asc" },
    });
    expect(logs).toHaveLength(4);
    expect((logs[0]?.signals as { surface?: string })?.surface).toBe("home");
  });

  it("reproduces profile scores from events within tolerance (replay invariant)", async () => {
    const events = await prisma.event.findMany({
      where: { tenantId, userId: "rank_u" },
      orderBy: { createdAt: "asc" },
    });
    const prof = await prisma.profile.findFirst({
      where: { tenantId, userId: "rank_u", category: "devops" },
    });
    expect(prof).not.toBeNull();

    const tenantRow = await prisma.tenant.findUnique({ where: { id: tenantId } });
    const settings = parseTenantSettings(tenantRow?.settings);
    const refNow = prof!.decayedAt;

    let replayedScore = 0;
    for (const ev of events.filter((e) => e.category === "devops")) {
      const w = settings.eventWeights[ev.eventType as keyof typeof settings.eventWeights] ?? 0;
      const mult = computeDwellMultiplier(ev.dwellSeconds);
      const ageDays = Math.max(
        0,
        (refNow.getTime() - ev.createdAt.getTime()) / (1000 * 60 * 60 * 24)
      );
      replayedScore += w * mult * computeDecayFactor(ageDays, settings.halfLifeDays);
    }

    expect(replayedScore).toBeCloseTo(prof!.score, 2);
  });
});
