import { createHash, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../../src/app";
import prisma from "../../src/lib/prisma";
import { resetRateLimits } from "../../src/middleware/rateLimit";
import { embedEntityIfChanged } from "../../src/services/embedding.service";
import { processOneJob } from "../../src/services/jobWorker.service";
import { DEFAULT_EMBEDDING_MODEL } from "../../src/services/vectorStore.service";

function sha256(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

describe("V4 Semantic Layer (Text Embeddings + pgvector)", () => {
  const suffix = randomUUID().slice(0, 8);
  const keyA = `ak_test_v4_a_${suffix}`;
  const keyB = `ak_test_v4_b_${suffix}`;
  let tenantAId = "";
  let tenantBId = "";

  beforeAll(async () => {
    resetRateLimits();
    const tA = await prisma.tenant.create({
      data: { name: `V4 Sem A ${suffix}`, apiKeyHash: sha256(keyA) },
    });
    const tB = await prisma.tenant.create({
      data: { name: `V4 Sem B ${suffix}`, apiKeyHash: sha256(keyB) },
    });
    tenantAId = tA.id;
    tenantBId = tB.id;
  });

  afterAll(async () => {
    const ids = [tenantAId, tenantBId].filter(Boolean);
    if (ids.length > 0) {
      await prisma.recommendationLog.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.userSemanticProfile.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.embeddingJob.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.entityEmbedding.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.event.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.profile.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.entity.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
    }
    await prisma.$disconnect();
  });

  it("embeds on catalog write via job queue, skips unchanged sourceHash, and supports model dual-write", async () => {
    const bulkRes = await request(app)
      .post("/entities/bulk")
      .set("x-api-key", keyA)
      .send({
        entities: [
          {
            entityId: "k8s-course",
            title: "Kubernetes in Practice",
            category: "platform-ops",
            metadata: { description: "Deploying microservices with helm and pods" },
          },
          {
            entityId: "docker-course",
            title: "Docker Mastery",
            category: "cloud-infra",
            metadata: { description: "Virtualization and container images" },
          },
          {
            entityId: "anc-headphones",
            title: "Aura Studio Headphones",
            category: "audio",
            metadata: { description: "Wireless acoustic music headset" },
          },
        ],
      });
    expect(bulkRes.status).toBe(201);

    // Tenant B item must stay isolated from Tenant A search
    await request(app)
      .post("/entities")
      .set("x-api-key", keyB)
      .send({
        entityId: "b-k8s",
        title: "Kubernetes Tenant B",
        category: "platform-ops",
      });

    // Process queued embed_entity jobs
    let processed = 0;
    while (processed < 10) {
      const r = await processOneJob({
        embed_entity: async (job) => {
          const payload = job.payload as { entityId: string; model?: string };
          const ent = await prisma.entity.findUnique({
            where: {
              tenantId_entityId: { tenantId: job.tenantId, entityId: payload.entityId },
            },
          });
          if (ent) {
            await embedEntityIfChanged(job.tenantId, ent, payload.model ?? DEFAULT_EMBEDDING_MODEL);
          }
        },
      });
      if (!r.processed) break;
      processed += 1;
    }
    expect(processed).toBeGreaterThanOrEqual(4);

    // Verify sourceHash skip on unchanged entity
    const k8s = await prisma.entity.findUnique({
      where: { tenantId_entityId: { tenantId: tenantAId, entityId: "k8s-course" } },
    });
    const recheck = await embedEntityIfChanged(tenantAId, k8s!);
    expect(recheck.embedded).toBe(false);

    // Verify zero-downtime model dual-write
    const dual = await embedEntityIfChanged(tenantAId, k8s!, "v4-text-384-v2");
    expect(dual.embedded).toBe(true);
  });

  it("POST /search returns matching results with zero keyword overlap and GET /entities/:id/similar works", async () => {
    // Query "container orchestration" has ZERO keyword overlap with "Kubernetes in Practice"
    const searchRes = await request(app)
      .post("/search")
      .set("x-api-key", keyA)
      .send({ query: "container orchestration", limit: 3 });

    expect(searchRes.status).toBe(200);
    const hitIds = searchRes.body.data.items.map((i: { entityId: string }) => i.entityId);
    expect(hitIds.slice(0, 2)).toContain("k8s-course");
    expect(hitIds.slice(0, 2)).toContain("docker-course");
    expect(hitIds).not.toContain("b-k8s");

    const simRes = await request(app)
      .get("/entities/docker-course/similar?limit=2")
      .set("x-api-key", keyA);
    expect(simRes.status).toBe(200);
    const simIds = simRes.body.data.items.map((i: { entityId: string }) => i.entityId);
    expect(simIds[0]).toBe("k8s-course");
    expect(simIds).not.toContain("docker-course");
  });

  it("hybrid retrieval surfaces cross-category semantic matches via user centroid", async () => {
    // User buys docker-course (category: cloud-infra) -> hybrid retrieval surfaces k8s-course (category: platform-ops)
    await request(app)
      .post("/events")
      .set("x-api-key", keyA)
      .send({
        userId: "sem_user",
        eventType: "purchase",
        entityId: "docker-course",
        category: "cloud-infra",
      });

    const recRes = await request(app)
      .post("/recommendations")
      .set("x-api-key", keyA)
      .send({ userId: "sem_user", limit: 3 });

    expect(recRes.status).toBe(200);
    expect(recRes.body.data.source).toBe("catalog");
    const items = recRes.body.data.items;
    expect(items[0].entityId).toBe("k8s-course");
    const reasons = items[0].reasons.map((r: { signal: string }) => r.signal);
    expect(reasons).toContain("semantic");
  });
});
