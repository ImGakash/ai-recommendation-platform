import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../../src/app";
import prisma from "../../src/lib/prisma";
import { resetRateLimits } from "../../src/middleware/rateLimit";
import { mineTenantSessions } from "../../src/services/mining.service";
import { AIRecommendationSDK } from "../../../SDK/src/index";

function sha256(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

describe("V3 Session Intent & Need Prediction", () => {
  const suffix = randomUUID().slice(0, 8);
  const keyA = `ak_test_v3_a_${suffix}`;
  const keyB = `ak_test_v3_b_${suffix}`;
  let tenantAId = "";
  let tenantBId = "";

  beforeAll(async () => {
    resetRateLimits();
    const tenantA = await prisma.tenant.create({
      data: { name: `V3 Tenant A ${suffix}`, apiKeyHash: sha256(keyA) },
    });
    const tenantB = await prisma.tenant.create({
      data: { name: `V3 Tenant B ${suffix}`, apiKeyHash: sha256(keyB) },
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
      await prisma.entityCooccurrence.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.categoryTransition.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.sessionProfile.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.session.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.event.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.profile.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.entity.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
    }
    await prisma.$disconnect();
  });

  it("same user with same long-term profile gets different recommendations across sessions & overrides affinity", async () => {
    await request(app)
      .post("/entities/bulk")
      .set("x-api-key", keyA)
      .send({
        entities: [
          { entityId: "lens-50mm", title: "50mm Lens", category: "photography" },
          { entityId: "lens-85mm", title: "85mm Lens", category: "photography" },
          { entityId: "laptop-pro", title: "Developer Laptop", category: "computers" },
          { entityId: "mech-keyboard", title: "Mechanical Keyboard", category: "peripherals" },
          { entityId: "monitor-arm", title: "Dual Monitor Arm", category: "desk-setup" },
          { entityId: "usb-dock", title: "USB-C Dock", category: "desk-setup" },
          { entityId: "studio-mic", title: "Studio Microphone", category: "audio" },
          { entityId: "pop-filter", title: "Pop Filter", category: "audio" },
        ],
      });

    // Historical sessions in Tenant A teaching: laptop-pro -> mech-keyboard -> monitor-arm
    const histEvents = [];
    for (let i = 0; i < 4; i++) {
      const histSid = `hist-s-${i}`;
      histEvents.push(
        {
          userId: `hist_u_${i}`,
          sessionId: histSid,
          eventType: "purchase",
          entityId: "laptop-pro",
          category: "computers",
        },
        {
          userId: `hist_u_${i}`,
          sessionId: histSid,
          eventType: "purchase",
          entityId: "mech-keyboard",
          category: "peripherals",
        },
        {
          userId: `hist_u_${i}`,
          sessionId: histSid,
          eventType: "purchase",
          entityId: "monitor-arm",
          category: "desk-setup",
        }
      );
    }
    const batchRes = await request(app)
      .post("/events/batch")
      .set("x-api-key", keyA)
      .send({ events: histEvents });
    expect(batchRes.status).toBe(201);

    // Tenant B has its own session on laptop-pro -> studio-mic (must NOT leak into Tenant A)
    await request(app)
      .post("/entities/bulk")
      .set("x-api-key", keyB)
      .send({
        entities: [
          { entityId: "laptop-pro", title: "B Laptop", category: "computers" },
          { entityId: "b-exclusive", title: "B Exclusive Item", category: "secret-b" },
        ],
      });
    await request(app)
      .post("/events")
      .set("x-api-key", keyB)
      .send({
        userId: "b_u",
        sessionId: "b_sess",
        eventType: "purchase",
        entityId: "laptop-pro",
        category: "computers",
      });
    await request(app)
      .post("/events")
      .set("x-api-key", keyB)
      .send({
        userId: "b_u",
        sessionId: "b_sess",
        eventType: "purchase",
        entityId: "b-exclusive",
        category: "secret-b",
      });

    // Run per-tenant mining twice (verifying idempotency / rebuildability & tenant isolation)
    const mineA1 = await mineTenantSessions(tenantAId);
    const mineA2 = await mineTenantSessions(tenantAId);
    expect(mineA2.cooccurrenceCount).toBe(mineA1.cooccurrenceCount);
    expect(mineA2.transitionCount).toBe(mineA1.transitionCount);

    await mineTenantSessions(tenantBId);

    const coA = await prisma.entityCooccurrence.findMany({ where: { tenantId: tenantAId } });
    expect(coA.some((c) => c.entityIdB === "b-exclusive")).toBe(false);

    // Photography lover user_photo
    await request(app)
      .post("/events")
      .set("x-api-key", keyA)
      .send({
        userId: "user_photo",
        eventType: "save",
        entityId: "lens-50mm",
        category: "photography",
      });

    // Session 1: desk-setup intent (laptop-pro + mech-keyboard) -> overrides photography affinity
    await request(app)
      .post("/events")
      .set("x-api-key", keyA)
      .send({
        userId: "user_photo",
        sessionId: "sess_desk",
        eventType: "click",
        entityId: "laptop-pro",
        category: "computers",
      });
    await request(app)
      .post("/events")
      .set("x-api-key", keyA)
      .send({
        userId: "user_photo",
        sessionId: "sess_desk",
        eventType: "click",
        entityId: "mech-keyboard",
        category: "peripherals",
      });

    // Session 2: audio intent
    await request(app)
      .post("/events")
      .set("x-api-key", keyA)
      .send({
        userId: "user_photo",
        sessionId: "sess_audio",
        eventType: "save",
        entityId: "studio-mic",
        category: "audio",
      });

    const recDesk = await request(app)
      .post("/recommendations")
      .set("x-api-key", keyA)
      .send({
        userId: "user_photo",
        sessionId: "sess_desk",
        currentEntityId: "mech-keyboard",
        limit: 5,
      });

    const recAudio = await request(app)
      .post("/recommendations")
      .set("x-api-key", keyA)
      .send({
        userId: "user_photo",
        sessionId: "sess_audio",
        currentEntityId: "studio-mic",
        limit: 5,
      });

    expect(recDesk.status).toBe(200);
    expect(recAudio.status).toBe(200);

    const deskIds = recDesk.body.data.items.map((i: { entityId: string }) => i.entityId);
    const audioIds = recAudio.body.data.items.map((i: { entityId: string }) => i.entityId);

    // Desk session surfaces monitor-arm at top and differs from audio session
    expect(deskIds[0]).toBe("monitor-arm");
    expect(deskIds).not.toEqual(audioIds);
    expect(audioIds).toContain("pop-filter");

    // Verify session_intent / cooccurrence_lift reasons are present
    const topReasons = recDesk.body.data.items[0].reasons.map(
      (r: { signal: string }) => r.signal
    );
    expect(topReasons).toContain("session_intent");
    expect(topReasons).toContain("cooccurrence_lift");
  });

  it("SDK auto-generates sessionId, propagates it on trackEvent, and calls POST /recommendations", async () => {
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const endpoint = `http://127.0.0.1:${port}`;

    try {
      const sdk = new AIRecommendationSDK();
      sdk.init({ apiKey: keyA, endpoint });
      sdk.identifyUser("sdk_v3_user");

      const sid1 = sdk.getSessionId();
      expect(typeof sid1).toBe("string");

      const ev = await sdk.trackEvent({
        eventType: "click",
        entityId: "laptop-pro",
        category: "computers",
      });
      expect(ev.sessionId).toBe(sid1);

      const recs = await sdk.getRecommendations({
        limit: 3,
        surface: "pdp",
        currentEntityId: "laptop-pro",
      });
      expect(recs.source).toBe("catalog");
      expect(recs.items.length).toBeGreaterThan(0);

      const sid2 = sdk.resetSession();
      expect(sid2).not.toBe(sid1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
