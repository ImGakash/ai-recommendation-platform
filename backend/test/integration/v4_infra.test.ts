import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import prisma from "../../src/lib/prisma";
import {
  EMBEDDING_DIM,
  searchSimilarByVector,
  upsertEntityEmbedding,
} from "../../src/services/vectorStore.service";
import { enqueueJob, processOneJob } from "../../src/services/jobWorker.service";

function sha256(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function unitVec(hotIndex: number): number[] {
  const arr = new Array<number>(EMBEDDING_DIM).fill(0);
  arr[hotIndex] = 1;
  return arr;
}

describe("V4 §10.1 Infrastructure (pgvector + HNSW + Job Worker)", () => {
  const suffix = randomUUID().slice(0, 8);
  let tenantAId = "";
  let tenantBId = "";

  beforeAll(async () => {
    const tA = await prisma.tenant.create({
      data: { name: `V4 Infra A ${suffix}`, apiKeyHash: sha256(`ak_v4_a_${suffix}`) },
    });
    const tB = await prisma.tenant.create({
      data: { name: `V4 Infra B ${suffix}`, apiKeyHash: sha256(`ak_v4_b_${suffix}`) },
    });
    tenantAId = tA.id;
    tenantBId = tB.id;
  });

  afterAll(async () => {
    const ids = [tenantAId, tenantBId].filter(Boolean);
    if (ids.length > 0) {
      await prisma.embeddingJob.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.entityEmbedding.deleteMany({ where: { tenantId: { in: ids } } });
      await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
    }
    await prisma.$disconnect();
  });

  it("has pgvector extension and HNSW cosine index installed on Supabase", async () => {
    const ext = await prisma.$queryRaw<Array<{ extname: string }>>`
      SELECT extname FROM pg_extension WHERE extname = 'vector'
    `;
    expect(ext.length).toBe(1);

    const idx = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes
      WHERE tablename = 'EntityEmbedding' AND indexname = 'EntityEmbedding_embedding_hnsw_idx'
    `;
    expect(idx.length).toBe(1);
  });

  it("stores 384-dim embeddings, enforces dimension check, and isolates vector search by tenant & model", async () => {
    await expect(
      upsertEntityEmbedding({
        tenantId: tenantAId,
        entityId: "bad_dim",
        sourceHash: "h0",
        vector: [1, 2, 3],
      })
    ).rejects.toThrow(/dimension mismatch/i);

    await upsertEntityEmbedding({
      tenantId: tenantAId,
      entityId: "a_item_1",
      model: "v4-text-384",
      sourceHash: "h1",
      vector: unitVec(0),
    });
    await upsertEntityEmbedding({
      tenantId: tenantAId,
      entityId: "a_item_2",
      model: "v4-text-384",
      sourceHash: "h2",
      vector: unitVec(1),
    });
    await upsertEntityEmbedding({
      tenantId: tenantBId,
      entityId: "b_item_1",
      model: "v4-text-384",
      sourceHash: "h3",
      vector: unitVec(0),
    });

    const hitsA = await searchSimilarByVector({
      tenantId: tenantAId,
      model: "v4-text-384",
      queryVector: unitVec(0),
      limit: 5,
    });

    expect(hitsA.map((h) => h.entityId)).toEqual(["a_item_1", "a_item_2"]);
    expect(hitsA[0]?.similarity).toBeCloseTo(1, 4);
    expect(hitsA.some((h) => h.entityId === "b_item_1")).toBe(false);
  });

  it("enqueues and processes EmbeddingJob via Postgres FOR UPDATE SKIP LOCKED worker", async () => {
    const job = await enqueueJob(tenantAId, "embed_entity", {
      entityId: "a_item_1",
      model: "v4-text-384",
    });
    expect(job.status).toBe("pending");

    const processedPayloads: unknown[] = [];
    const res = await processOneJob(
      {
        embed_entity: async (j) => {
          processedPayloads.push(j.payload);
        },
      },
      tenantAId
    );

    expect(res.processed).toBe(true);
    expect(res.jobId).toBe(job.id);
    expect(res.status).toBe("completed");
    expect(processedPayloads).toEqual([{ entityId: "a_item_1", model: "v4-text-384" }]);
  });
});
