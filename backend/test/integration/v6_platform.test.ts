import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../../src/app";
import prisma from "../../src/lib/prisma";
import { resetRateLimits } from "../../src/middleware/rateLimit";
import { AIRecommendationSDK } from "../../../SDK/src/index";

function sha256(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

describe("V6 Developer Platform Maturity", () => {
  const suffix = randomUUID().slice(0, 8);
  let secretKey = `ak_live_v6_${suffix}`;
  let pubKey = `pk_live_v6_${suffix}`;
  let tenantId = "";

  beforeAll(async () => {
    resetRateLimits();
    const tenant = await prisma.tenant.create({
      data: {
        name: `V6 Tenant ${suffix}`,
        apiKeyHash: sha256(secretKey),
        publishableKeyHash: sha256(pubKey),
        tokenSecret: randomBytes(32).toString("hex"),
      },
    });
    tenantId = tenant.id;

    await request(app)
      .post("/entities/bulk")
      .set("x-api-key", secretKey)
      .send({
        entities: [
          { entityId: "v6-item-1", title: "V6 Item 1", category: "devops" },
          { entityId: "v6-item-2", title: "V6 Item 2", category: "devops" },
        ],
      });
  });

  afterAll(async () => {
    if (tenantId) {
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.experiment.deleteMany({ where: { tenantId } });
      await prisma.mediaAsset.deleteMany({ where: { tenantId } });
      await prisma.recommendationLog.deleteMany({ where: { tenantId } });
      await prisma.userSemanticProfile.deleteMany({ where: { tenantId } });
      await prisma.embeddingJob.deleteMany({ where: { tenantId } });
      await prisma.entityEmbedding.deleteMany({ where: { tenantId } });
      await prisma.sessionProfile.deleteMany({ where: { tenantId } });
      await prisma.session.deleteMany({ where: { tenantId } });
      await prisma.event.deleteMany({ where: { tenantId } });
      await prisma.profile.deleteMany({ where: { tenantId } });
      await prisma.entity.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    await prisma.$disconnect();
  });

  it("enforces key split: publishable key + userA token cannot read userB or secret routes", async () => {
    const tokRes = await request(app)
      .post("/auth/user-token")
      .set("x-api-key", secretKey)
      .send({ userId: "userA", ttlSeconds: 300 });
    expect(tokRes.status).toBe(201);
    const userAToken = tokRes.body.data.token as string;

    // Publishable key without Bearer token -> 401
    const noTok = await request(app)
      .get("/recommendations/userA")
      .set("x-api-key", pubKey);
    expect(noTok.status).toBe(401);

    // Publishable key + userA token CAN read userA recommendations
    const okRec = await request(app)
      .get("/recommendations/userA")
      .set("x-api-key", pubKey)
      .set("Authorization", `Bearer ${userAToken}`);
    expect(okRec.status).toBe(200);

    // Publishable key + userA token CANNOT read userB recommendations -> 403
    const crossUser = await request(app)
      .get("/recommendations/userB")
      .set("x-api-key", pubKey)
      .set("Authorization", `Bearer ${userAToken}`);
    expect(crossUser.status).toBe(403);
    expect(crossUser.body.error.code).toBe("FORBIDDEN_USER_SCOPE");

    // Publishable key CANNOT call secret-only routes -> 403
    const secretOnly = await request(app)
      .get("/entities")
      .set("x-api-key", pubKey)
      .set("Authorization", `Bearer ${userAToken}`);
    expect(secretOnly.status).toBe(403);
    expect(secretOnly.body.error.code).toBe("FORBIDDEN_KEY_SCOPE");
  });

  it("runs an A/B experiment end-to-end and attributes CTR & conversions per algorithmVersion", async () => {
    const expRes = await request(app)
      .post("/analytics/experiments")
      .set("x-api-key", secretKey)
      .send({
        name: `ab_${suffix}`,
        variants: [
          { name: "control", weight: 50, algorithmVersion: "v6-control" },
          { name: "treatment", weight: 50, algorithmVersion: "v6-treatment" },
        ],
      });
    expect(expRes.status).toBe(201);

    const recRes = await request(app)
      .post("/recommendations")
      .set("x-api-key", secretKey)
      .send({ userId: "ab_user_1", limit: 2 });
    expect(recRes.status).toBe(200);
    const topItem = recRes.body.data.items[0].entityId;

    await request(app)
      .post("/events")
      .set("x-api-key", secretKey)
      .send({
        userId: "ab_user_1",
        eventType: "click",
        entityId: topItem,
        category: "devops",
      });

    const analyticsRes = await request(app)
      .get("/analytics/overview")
      .set("x-api-key", secretKey);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.attribution.length).toBeGreaterThanOrEqual(1);
    const entry = analyticsRes.body.data.attribution.find(
      (a: { clicks: number }) => a.clicks >= 1
    );
    expect(entry).toBeDefined();
    expect(entry.ctr).toBeGreaterThan(0);
  });

  it("supports SDK batching, consent gating, alias merging, compliance export & erasure, and key rotation", async () => {
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const endpoint = `http://127.0.0.1:${port}`;

    try {
      const sdk = new AIRecommendationSDK();
      sdk.init({ apiKey: secretKey, endpoint, batchSize: 10 });

      // Consent gating
      sdk.setConsent(false);
      await expect(
        sdk.trackEvent({ eventType: "view", entityId: "v6-item-1", category: "devops" })
      ).rejects.toMatchObject({ code: "CONSENT_REQUIRED" });

      sdk.setConsent(true);
      const anonId = sdk.getAnonymousId();
      sdk.enqueueEvent({
        eventType: "view",
        entityId: "v6-item-1",
        category: "devops",
      });
      const flushed = await sdk.flush();
      expect(flushed.count).toBe(1);

      const aliasRes = await sdk.alias("gdpr_user");
      expect(aliasRes.mergedEvents).toBe(1);
      expect(anonId).toMatch(/^anon_/);

      // Export
      const expRes = await request(app)
        .get("/compliance/users/gdpr_user/export")
        .set("x-api-key", secretKey);
      expect(expRes.status).toBe(200);
      expect(expRes.body.data.events.length).toBe(1);

      // Erasure
      const delRes = await request(app)
        .delete("/compliance/users/gdpr_user")
        .set("x-api-key", secretKey);
      expect(delRes.status).toBe(200);
      expect(delRes.body.data.erased).toBe(true);
      expect(delRes.body.data.deletedEvents).toBe(1);

      const remainingEvents = await prisma.event.count({
        where: { tenantId, userId: "gdpr_user" },
      });
      expect(remainingEvents).toBe(0);

      // Key rotation
      const rotRes = await request(app)
        .post("/tenant/keys/rotate")
        .set("x-api-key", secretKey);
      expect(rotRes.status).toBe(201);
      const newSecret = rotRes.body.data.secretKey as string;
      const newPub = rotRes.body.data.publishableKey as string;

      const oldKeyCheck = await request(app)
        .get("/entities")
        .set("x-api-key", secretKey);
      expect(oldKeyCheck.status).toBe(401);

      const newKeyCheck = await request(app)
        .get("/entities")
        .set("x-api-key", newSecret);
      expect(newKeyCheck.status).toBe(200);

      secretKey = newSecret;
      pubKey = newPub;
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
