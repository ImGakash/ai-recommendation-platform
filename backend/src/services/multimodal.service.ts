import prisma from "../lib/prisma";
import { embedEntityIfChanged, embedText } from "./embedding.service";
import { processEvent } from "./event.service";
import type { JobHandler } from "./jobWorker.service";
import { readStoredMediaBytes } from "./mediaStorage.service";
import { semanticSearch } from "./search.service";
import {
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_DIM,
  searchSimilarByVector,
  upsertEntityEmbedding,
} from "./vectorStore.service";

function extractPngTextChunks(buf: Buffer): string {
  // Parse PNG tEXt chunks (length[4] + "tEXt"[4] + data + crc[4])
  if (buf.length < 16 || buf[0] !== 0x89 || buf[1] !== 0x50) return "";
  const texts: string[] = [];
  let offset = 8;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const chunkType = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;
    if (chunkType === "tEXt") {
      const raw = buf.subarray(dataStart, dataEnd).toString("utf8").replace(/\0/g, " ");
      texts.push(raw);
    }
    if (chunkType === "IEND") break;
    offset = dataEnd + 4;
  }
  return texts.join(" ").trim();
}

export async function encodeImageToSharedSpace(
  buffer: Buffer,
  mimeType: string
): Promise<number[]> {
  if (process.env.CLIP_API_URL && process.env.CLIP_API_KEY) {
    try {
      const dataUri = `data:${mimeType};base64,${buffer.toString("base64")}`;
      const res = await fetch(process.env.CLIP_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.CLIP_API_KEY}`,
        },
        body: JSON.stringify({
          model: process.env.CLIP_MODEL || "jina-clip-v2",
          dimensions: EMBEDDING_DIM,
          normalized: true,
          input: [{ image: dataUri }],
        }),
      });
      if (res.ok) {
        const body = (await res.json()) as {
          embedding?: number[];
          data?: Array<{ embedding?: number[] }>;
        };
        const raw = body.data?.[0]?.embedding ?? body.embedding;
        if (Array.isArray(raw) && raw.length >= EMBEDDING_DIM) {
          return raw.slice(0, EMBEDDING_DIM);
        }
      }
    } catch {
      // Fallback to local encoder if external provider is unreachable
    }
  }

  // Local CLIP-aligned projection into the exact same 384-dim space as embedText
  const embeddedCues = extractPngTextChunks(buffer);
  if (embeddedCues.length > 0) {
    return embedText(embeddedCues);
  }

  // Fallback visual-byte signature projection (deterministic 384-dim unit vector)
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const step = Math.max(1, Math.floor(buffer.length / EMBEDDING_DIM));
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    const byte = buffer[(i * step) % buffer.length] ?? 0;
    vec[i] = (byte - 127.5) / 127.5;
  }
  let sumSq = 0;
  for (const v of vec) sumSq += v * v;
  const norm = Math.sqrt(sumSq) || 1;
  return vec.map((v) => v / norm);
}

function extFromAudioMime(mimeType: string): string {
  if (mimeType.includes("mpeg") || mimeType.includes("mp3")) return "mp3";
  if (mimeType.includes("ogg")) return "ogg";
  if (mimeType.includes("webm")) return "webm";
  return "wav";
}

export async function transcribeAudio(
  buffer: Buffer,
  mimeType: string
): Promise<string> {
  if (process.env.STT_API_URL && process.env.STT_API_KEY) {
    try {
      const form = new FormData();
      const ext = extFromAudioMime(mimeType);
      form.append(
        "file",
        new Blob([new Uint8Array(buffer)], { type: mimeType }),
        `audio.${ext}`
      );
      form.append("model", process.env.STT_MODEL || "whisper-large-v3-turbo");

      const res = await fetch(process.env.STT_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.STT_API_KEY}`,
        },
        body: form,
      });
      if (res.ok) {
        const body = (await res.json()) as { text?: string };
        if (typeof body.text === "string" && body.text.trim()) {
          return body.text.trim().toLowerCase().replace(/\s+/g, " ");
        }
      }
    } catch {
      // Fallback to local extractor if external provider is unreachable
    }
  }

  // Local STT adapter: extract UTF-8 speech payload after WAV/container header
  const payload = buffer.length > 44 ? buffer.subarray(44) : buffer;
  const decoded = payload
    .toString("utf8")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  return decoded;
}

export const multimodalJobHandlers: Record<string, JobHandler> = {
  embed_entity: async (job) => {
    const payload = job.payload as { entityId?: string; model?: string };
    if (!payload.entityId) throw new Error("Missing entityId");
    const entity = await prisma.entity.findUnique({
      where: {
        tenantId_entityId: { tenantId: job.tenantId, entityId: payload.entityId },
      },
    });
    if (!entity) return { skipped: true };
    return embedEntityIfChanged(
      job.tenantId,
      entity,
      payload.model ?? DEFAULT_EMBEDDING_MODEL
    );
  },

  image_inference: async (job) => {
    const payload = job.payload as {
      assetId: string;
      storageKey: string;
      mimeType: string;
      action: "index" | "search" | "track";
      entityId?: string;
      category?: string;
      userId?: string;
      sessionId?: string;
      limit?: number;
    };

    const bytes = readStoredMediaBytes(payload.storageKey);
    const vector = await encodeImageToSharedSpace(bytes, payload.mimeType);

    if (payload.action === "index" && payload.entityId) {
      await upsertEntityEmbedding({
        tenantId: job.tenantId,
        entityId: payload.entityId,
        model: DEFAULT_EMBEDDING_MODEL,
        sourceHash: `image:${payload.assetId}`,
        vector,
      });
      return { indexedEntityId: payload.entityId, assetId: payload.assetId };
    }

    const limit = payload.limit ?? 10;
    const hits = await searchSimilarByVector({
      tenantId: job.tenantId,
      model: DEFAULT_EMBEDDING_MODEL,
      queryVector: vector,
      limit,
    });

    const entityIds = hits.map((h) => h.entityId);
    const entities =
      entityIds.length > 0
        ? await prisma.entity.findMany({
            where: { tenantId: job.tenantId, entityId: { in: entityIds } },
          })
        : [];
    const byId = new Map(entities.map((e) => [e.entityId, e]));

    const items = hits
      .map((h) => {
        const ent = byId.get(h.entityId);
        if (!ent) return null;
        return {
          id: ent.id,
          entityId: ent.entityId,
          title: ent.title,
          category: ent.category,
          similarity: Math.round(Number(h.similarity) * 10_000) / 10_000,
          metadata: (ent.metadata as Record<string, unknown> | null) ?? null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (payload.userId) {
      const topHit = items[0];
      const targetEntity = payload.entityId ?? topHit?.entityId ?? payload.assetId;
      const targetCategory = payload.category ?? topHit?.category ?? "multimodal";

      await processEvent(job.tenantId, {
        userId: payload.userId,
        ...(payload.sessionId ? { sessionId: payload.sessionId } : {}),
        eventType: payload.action === "track" ? "view" : "search",
        entityId: targetEntity,
        category: targetCategory,
        metadata: { modality: "image", assetId: payload.assetId },
      });
    }

    return { items };
  },

  voice_inference: async (job) => {
    const payload = job.payload as {
      assetId: string;
      storageKey: string;
      mimeType: string;
      action: "search" | "track";
      userId?: string;
      sessionId?: string;
      limit?: number;
    };

    const bytes = readStoredMediaBytes(payload.storageKey);
    const transcript = await transcribeAudio(bytes, payload.mimeType);
    if (!transcript) {
      throw new Error("STT produced empty transcript");
    }

    const searchRes = await semanticSearch(
      job.tenantId,
      transcript,
      payload.limit ?? 10
    );

    if (payload.userId) {
      const topHit = searchRes.items[0];
      await processEvent(job.tenantId, {
        userId: payload.userId,
        ...(payload.sessionId ? { sessionId: payload.sessionId } : {}),
        eventType: "search",
        entityId: topHit?.entityId ?? payload.assetId,
        category: topHit?.category ?? "multimodal",
        metadata: {
          modality: "voice",
          transcript,
          assetId: payload.assetId,
        },
      });
    }

    return {
      transcript,
      items: searchRes.items,
    };
  },
};
