import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../../src/app";
import prisma from "../../src/lib/prisma";
import { resetRateLimits } from "../../src/middleware/rateLimit";
import { AIRecommendationSDK, SDKError } from "../../../SDK/src/index";

function sha256(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

describe("V1.5 Hardening Integration Suite", () => {
  const suffix = randomUUID().slice(0, 8);
  const keyA = `ak_test_tenantA_${suffix}`;
  const keyB = `ak_test_tenantB_${suffix}`;
  let tenantAId = "";
  let tenantBId = "";

  beforeAll(async () => {
    resetRateLimits();
    const tenantA = await prisma.tenant.create({
      data: { name: `Tenant A ${suffix}`, apiKeyHash: sha256(keyA) },
    });
    const tenantB = await prisma.tenant.create({
      data: { name: `Tenant B ${suffix}`, apiKeyHash: sha256(keyB) },
    });
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;
  });

  afterAll(async () => {
    const ids = [tenantAId, tenantBId].filter(Boolean);
    if (ids.length > 0) {
      await prisma.embeddingJob.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.entityEmbedding.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.userSemanticProfile.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.recommendationLog.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.event.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.profile.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.entity.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
    }
    await prisma.$disconnect();
  });

  it("requires valid x-api-key on every protected route and keeps /health open", async () => {
    const health = await request(app).get("/health");
    expect(health.status).toBe(200);
    expect(health.body.success).toBe(true);

    const routes = [
      request(app).post("/events").send({}),
      request(app).post("/entities").send({}),
      request(app).post("/entities/bulk").send({}),
      request(app).get("/entities"),
      request(app).get("/recommendations/u1"),
      request(app).get("/profiles/u1"),
    ];

    for (const reqCall of routes) {
      const res = await reqCall;
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("MISSING_API_KEY");
      expect(typeof res.body.error.requestId).toBe("string");
    }

    const badKey = await request(app)
      .get("/entities")
      .set("x-api-key", "ak_live_nonexistent_key");
    expect(badKey.status).toBe(401);
    expect(badKey.body.error.code).toBe("INVALID_API_KEY");
  });

  it("enforces complete tenant isolation for entities, profiles, events, and recommendations", async () => {
    // Both tenants own entityId "prod_1" and share userId "u1"
    const eA1 = await request(app)
      .post("/entities")
      .set("x-api-key", keyA)
      .send({ entityId: "prod_1", title: "SmartMart Headphones", category: "audio" });
    expect(eA1.status).toBe(201);

    const eA2 = await request(app)
      .post("/entities")
      .set("x-api-key", keyA)
      .send({ entityId: "prod_2", title: "SmartMart Speaker", category: "audio" });
    expect(eA2.status).toBe(201);

    const eB1 = await request(app)
      .post("/entities")
      .set("x-api-key", keyB)
      .send({ entityId: "prod_1", title: "MusicApp Track", category: "audio" });
    expect(eB1.status).toBe(201);

    // Tenant A tracks purchase on prod_1, Tenant B tracks view on prod_1
    const evA = await request(app)
      .post("/events")
      .set("x-api-key", keyA)
      .send({ userId: "u1", eventType: "purchase", entityId: "prod_1", category: "audio" });
    expect(evA.status).toBe(201);

    const evB = await request(app)
      .post("/events")
      .set("x-api-key", keyB)
      .send({ userId: "u1", eventType: "view", entityId: "prod_1", category: "audio" });
    expect(evB.status).toBe(201);

    // 1. Two separate Profile rows exist with independent scores (10 vs 1)
    const profiles = await prisma.profile.findMany({
      where: { tenantId: { in: [tenantAId, tenantBId] }, userId: "u1", category: "audio" },
    });
    expect(profiles).toHaveLength(2);
    expect(profiles.find((p) => p.tenantId === tenantAId)?.score).toBe(10);
    expect(profiles.find((p) => p.tenantId === tenantBId)?.score).toBe(1);

    // 2. Tenant A recommendations contain zero Tenant B entities, and exclude purchased prod_1
    const recA = await request(app)
      .get("/recommendations/u1")
      .set("x-api-key", keyA);
    expect(recA.status).toBe(200);
    expect(recA.body.data.source).toBe("catalog");
    const recAIds = recA.body.data.items.map((i: { entityId: string }) => i.entityId);
    expect(recAIds).toEqual(["prod_2"]);

    // 3. Tenant B tracking prod_1 did NOT overwrite Tenant A's Entity row
    const entityA = await prisma.entity.findUnique({
      where: { tenantId_entityId: { tenantId: tenantAId, entityId: "prod_1" } },
    });
    expect(entityA?.title).toBe("SmartMart Headphones");
  });

  it("accumulates 50 parallel events atomically without lost updates", async () => {
    const requests = Array.from({ length: 50 }, () =>
      request(app)
        .post("/events")
        .set("x-api-key", keyA)
        .send({
          userId: "concurrent_u",
          eventType: "view",
          entityId: "prod_2",
          category: "concurrency",
        })
    );

    const responses = await Promise.all(requests);
    expect(responses.every((r) => r.status === 201)).toBe(true);

    const profRes = await request(app)
      .get("/profiles/concurrent_u")
      .set("x-api-key", keyA);
    expect(profRes.status).toBe(200);
    const catProfile = profRes.body.data.find(
      (p: { category: string }) => p.category === "concurrency"
    );
    expect(catProfile?.eventCount).toBe(50);
    expect(catProfile?.score).toBeCloseTo(50, 2);
  });

  it("rejects unknown eventType, extra fields, and oversized metadata with 422 without writing rows", async () => {
    const beforeCount = await prisma.event.count({ where: { tenantId: tenantAId } });

    const badType = await request(app)
      .post("/events")
      .set("x-api-key", keyA)
      .send({
        userId: "val_u",
        eventType: "hover",
        entityId: "prod_1",
        category: "audio",
      });
    expect(badType.status).toBe(422);
    expect(badType.body.error.code).toBe("VALIDATION_ERROR");

    const extraField = await request(app)
      .post("/events")
      .set("x-api-key", keyA)
      .send({
        userId: "val_u",
        eventType: "view",
        entityId: "prod_1",
        category: "audio",
        tenantId: "spoofed_tenant",
      });
    expect(extraField.status).toBe(422);

    const bigMeta = await request(app)
      .post("/events")
      .set("x-api-key", keyA)
      .send({
        userId: "val_u",
        eventType: "view",
        entityId: "prod_1",
        category: "audio",
        metadata: { blob: "x".repeat(9000) },
      });
    expect(bigMeta.status).toBe(422);

    const afterCount = await prisma.event.count({ where: { tenantId: tenantAId } });
    expect(afterCount).toBe(beforeCount);
  });

  it("supports bulk entity upsert, cursor pagination, and cold-start recommendations", async () => {
    const bulk = await request(app)
      .post("/entities/bulk")
      .set("x-api-key", keyB)
      .send({
        entities: [
          { entityId: "b_item_1", title: "B1", category: "rock" },
          { entityId: "b_item_2", title: "B2", category: "rock" },
          { entityId: "b_item_3", title: "B3", category: "jazz" },
        ],
      });
    expect(bulk.status).toBe(201);
    expect(bulk.body.data).toHaveLength(3);

    const page1 = await request(app)
      .get("/entities?limit=2")
      .set("x-api-key", keyB);
    expect(page1.status).toBe(200);
    expect(page1.body.data.items).toHaveLength(2);
    expect(typeof page1.body.data.nextCursor).toBe("string");

    const page2 = await request(app)
      .get(`/entities?limit=2&cursor=${page1.body.data.nextCursor}`)
      .set("x-api-key", keyB);
    expect(page2.status).toBe(200);
    expect(page2.body.data.items.length).toBeGreaterThanOrEqual(2);

    const cold = await request(app)
      .get("/recommendations/never_seen_user")
      .set("x-api-key", keyB);
    expect(cold.status).toBe(200);
    expect(cold.body.data.source).toBe("cold_start");
    expect(Array.isArray(cold.body.data.items)).toBe(true);
    expect(cold.body.data.items.length).toBeGreaterThan(0);
  });

  it("keeps two SDK instances independent and throws typed SDKError on 4xx", async () => {
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const endpoint = `http://127.0.0.1:${port}`;

    try {
      const sdkA = new AIRecommendationSDK();
      sdkA.init({ apiKey: keyA, endpoint, timeoutMs: 30000 });
      sdkA.identifyUser("u1");

      const sdkB = new AIRecommendationSDK();
      sdkB.init({ apiKey: keyB, endpoint, timeoutMs: 30000 });
      sdkB.identifyUser("u1");

      const [recsA, recsB] = await Promise.all([
        sdkA.getRecommendations(),
        sdkB.getRecommendations(),
      ]);

      expect(recsA.source).toBe("catalog");
      expect(recsB.source).toBe("catalog");
      expect(recsA.items.some((i) => i.title === "MusicApp Track")).toBe(false);
      expect(recsB.items.some((i) => i.title === "SmartMart Headphones")).toBe(false);

      const badSdk = new AIRecommendationSDK();
      badSdk.init({ apiKey: "ak_invalid", endpoint });
      badSdk.identifyUser("u1");

      await expect(badSdk.getRecommendations()).rejects.toMatchObject({
        name: "SDKError",
        code: "INVALID_API_KEY",
        status: 401,
      });

      try {
        await badSdk.getRecommendations();
      } catch (err) {
        expect(err).toBeInstanceOf(SDKError);
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
