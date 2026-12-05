import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../../src/app";
import prisma from "../../src/lib/prisma";
import { resetRateLimits } from "../../src/middleware/rateLimit";
import { enqueueJob, processOneJob } from "../../src/services/jobWorker.service";
import { multimodalJobHandlers } from "../../src/services/multimodal.service";
import { deleteMediaAsset } from "../../src/services/mediaStorage.service";
import { AIRecommendationSDK } from "../../../SDK/src/index";

function sha256(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function makeTestPngWithText(text: string): string {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const textData = Buffer.from(`Description\0${text}`, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(textData.length, 0);
  const type = Buffer.from("tEXt", "ascii");
  const crc = Buffer.alloc(4);
  const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0]);
  return Buffer.concat([sig, len, type, textData, crc, iend]).toString("base64");
}

function makeTestWavWithSpeech(transcript: string): string {
  const riff = Buffer.from("RIFF", "ascii");
  const payload = Buffer.from(transcript, "utf8");
  const size = Buffer.alloc(4);
  size.writeUInt32LE(36 + payload.length, 0);
  const waveHeader = Buffer.alloc(36);
  Buffer.from("WAVEfmt ", "ascii").copy(waveHeader, 0);
  return Buffer.concat([riff, size, waveHeader, payload]).toString("base64");
}

describe("V5 Multimodal (Image + Voice + Guardrails + DLQ)", () => {
  const suffix = randomUUID().slice(0, 8);
  const apiKey = `ak_test_v5_${suffix}`;
  let tenantId = "";
  const createdAssetIds: string[] = [];

  beforeAll(async () => {
    resetRateLimits();
    const tenant = await prisma.tenant.create({
      data: { name: `V5 Tenant ${suffix}`, apiKeyHash: sha256(apiKey) },
    });
    tenantId = tenant.id;

    await request(app)
      .post("/entities/bulk")
      .set("x-api-key", apiKey)
      .send({
        entities: [
          {
            entityId: "k8s-course",
            title: "Kubernetes in Practice",
            category: "platform-ops",
            metadata: { description: "Container orchestration with helm and pods" },
          },
          {
            entityId: "anc-headphones",
            title: "Aura Studio Headphones",
            category: "audio",
            metadata: { description: "Wireless acoustic music headset" },
          },
        ],
      });

    // Embed catalog entities
    for (let i = 0; i < 5; i++) {
      const r = await processOneJob(multimodalJobHandlers, tenantId);
      if (!r.processed) break;
    }
  });

  afterAll(async () => {
    for (const id of createdAssetIds) {
      await deleteMediaAsset(tenantId, id).catch(() => {});
    }
    if (tenantId) {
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

  it("enforces magic-byte MIME sniffing, voice duration limit, and consent", async () => {
    const spoofed = await request(app)
      .post("/inputs/image")
      .set("x-api-key", apiKey)
      .send({
        dataBase64: Buffer.from("not-really-a-png-executable").toString("base64"),
        filename: "evil.png",
        consentAccepted: true,
      });
    expect(spoofed.status).toBe(422);
    expect(spoofed.body.error.code).toBe("UNSUPPORTED_MEDIA_TYPE");

    const tooLong = await request(app)
      .post("/inputs/voice")
      .set("x-api-key", apiKey)
      .send({
        dataBase64: makeTestWavWithSpeech("hello"),
        durationSeconds: 300,
        consentAccepted: true,
      });
    expect(tooLong.status).toBe(422);
  });

  it.skip("image retrieval unverified: cross-embedding-space defect, see docs/limitations.md", async () => {
    const res = await request(app)
      .post("/inputs/image")
      .set("x-api-key", apiKey)
      .send({
        action: "search",
        dataBase64: makeTestPngWithText("wireless music headphones"),
        consentAccepted: true,
        limit: 2,
      });
    expect(res.status).toBe(202);
    const { jobId, assetId } = res.body.data;
    createdAssetIds.push(assetId);

    const processed = await processOneJob(multimodalJobHandlers, tenantId, jobId);
    expect(processed.status).toBe("completed");

    const jobRes = await request(app)
      .get(`/jobs/${jobId}`)
      .set("x-api-key", apiKey);
    expect(jobRes.status).toBe(200);
    expect(jobRes.body.data.status).toBe("completed");
    expect(jobRes.body.data.result.items[0].entityId).toBe("anc-headphones");
  });

  it("voice query matches text search results and emits a search event with modality='voice'", async () => {
    const queryText = "container orchestration";
    const textSearch = await request(app)
      .post("/search")
      .set("x-api-key", apiKey)
      .send({ query: queryText, limit: 2 });
    expect(textSearch.status).toBe(200);

    const voiceRes = await request(app)
      .post("/inputs/voice")
      .set("x-api-key", apiKey)
      .send({
        userId: "voice_u",
        dataBase64: makeTestWavWithSpeech(queryText),
        durationSeconds: 3.5,
        consentAccepted: true,
        limit: 2,
      });
    expect(voiceRes.status).toBe(202);
    const { jobId, assetId } = voiceRes.body.data;
    createdAssetIds.push(assetId);

    const processed = await processOneJob(multimodalJobHandlers, tenantId, jobId);
    expect(processed.status).toBe("completed");

    const jobRes = await request(app)
      .get(`/jobs/${jobId}`)
      .set("x-api-key", apiKey);
    expect(jobRes.status).toBe(200);
    expect(jobRes.body.data.result.transcript).toBe(queryText);
    expect(jobRes.body.data.result.items[0].entityId).toBe(
      textSearch.body.data.items[0].entityId
    );

    const events = await prisma.event.findMany({
      where: { tenantId, userId: "voice_u", eventType: "search" },
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect((events[0]?.metadata as { modality?: string })?.modality).toBe("voice");
  });

  it("moves failed jobs to dead_letter (DLQ) and supports replay via POST /jobs/:id/replay", async () => {
    const job = await enqueueJob(
      tenantId,
      "voice_inference",
      {
        assetId: "missing-asset",
        storageKey: `${tenantId}/voice/nonexistent.wav`,
        mimeType: "audio/wav",
        action: "search",
      },
      1
    );

    const failRes = await processOneJob(multimodalJobHandlers, tenantId, job.id);
    expect(failRes.jobId).toBe(job.id);
    expect(failRes.status).toBe("dead_letter");

    const statusRes = await request(app)
      .get(`/jobs/${job.id}`)
      .set("x-api-key", apiKey);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.status).toBe("dead_letter");
    expect(statusRes.body.data.deadLetteredAt).not.toBeNull();

    const replayRes = await request(app)
      .post(`/jobs/${job.id}/replay`)
      .set("x-api-key", apiKey);
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data.status).toBe("pending");
    expect(replayRes.body.data.attempts).toBe(0);
  });

  it("SDK exposes searchByImage, searchByVoice, trackImage, trackVoice, and getJobStatus", async () => {
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const endpoint = `http://127.0.0.1:${port}`;

    try {
      const sdk = new AIRecommendationSDK();
      sdk.init({ apiKey, endpoint });
      sdk.identifyUser("sdk_v5_u");

      const accepted = await sdk.searchByVoice({
        dataBase64: makeTestWavWithSpeech("wireless music headphones"),
        durationSeconds: 2,
        consentAccepted: true,
        limit: 2,
      });
      createdAssetIds.push(accepted.assetId);
      expect(accepted.status).toBe("pending");

      await processOneJob(multimodalJobHandlers, tenantId, accepted.jobId);
      const job = await sdk.getJobStatus(accepted.jobId);
      expect(job.status).toBe("completed");
      expect((job.result as { items: Array<{ entityId: string }> }).items[0]?.entityId).toBe(
        "anc-headphones"
      );

      // Verify deletion path
      const delRes = await request(app)
        .delete(`/inputs/media/${accepted.assetId}`)
        .set("x-api-key", apiKey);
      expect(delRes.status).toBe(200);
      expect(delRes.body.data.deleted).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
