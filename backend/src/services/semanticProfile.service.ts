import { randomUUID } from "node:crypto";
import prisma from "../lib/prisma";
import { getTenantSettings } from "./tenantSettings.service";
import { computeDecayFactor, computeDwellMultiplier } from "../utils/scoring";
import {
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_DIM,
} from "./vectorStore.service";

function parseVectorText(vecText: string): number[] {
  return vecText
    .replace(/^\[|\]$/g, "")
    .split(",")
    .map(Number);
}

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (const v of vec) sumSq += v * v;
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

export async function computeAndSaveUserCentroid(
  tenantId: string,
  userId: string,
  model = DEFAULT_EMBEDDING_MODEL,
  now = new Date()
): Promise<number[] | null> {
  const [settings, events] = await Promise.all([
    getTenantSettings(tenantId),
    prisma.event.findMany({
      where: { tenantId, userId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { entityId: true, eventType: true, dwellSeconds: true, createdAt: true },
    }),
  ]);

  if (events.length === 0) return null;

  const entityIds = [...new Set(events.map((e) => e.entityId))];
  const embRows = await prisma.$queryRaw<Array<{ entityId: string; vec_text: string }>>`
    SELECT "entityId", "embedding"::text AS "vec_text"
    FROM "EntityEmbedding"
    WHERE "tenantId" = ${tenantId}
      AND "model" = ${model}
      AND "entityId" = ANY(${entityIds})
  `;

  if (embRows.length === 0) return null;

  const vecByEntity = new Map(
    embRows.map((r) => [r.entityId, parseVectorText(r.vec_text)])
  );

  const centroid = new Array<number>(EMBEDDING_DIM).fill(0);
  let totalWeight = 0;

  for (const ev of events) {
    const vec = vecByEntity.get(ev.entityId);
    if (!vec) continue;

    const baseWeight =
      settings.eventWeights[ev.eventType as keyof typeof settings.eventWeights] ?? 1;
    const dwellMult = computeDwellMultiplier(ev.dwellSeconds);
    const ageDays = Math.max(0, (now.getTime() - ev.createdAt.getTime()) / 86_400_000);
    const w = baseWeight * dwellMult * computeDecayFactor(ageDays, settings.halfLifeDays);

    if (w <= 0) continue;
    totalWeight += w;
    for (let i = 0; i < EMBEDDING_DIM; i++) {
      centroid[i] = (centroid[i] ?? 0) + w * (vec[i] ?? 0);
    }
  }

  if (totalWeight <= 0) return null;

  const normalized = l2Normalize(centroid);
  const vecLiteral = `[${normalized.join(",")}]`;
  const id = randomUUID();

  await prisma.$executeRaw`
    INSERT INTO "UserSemanticProfile" ("id", "tenantId", "userId", "model", "dim", "centroid", "updatedAt")
    VALUES (${id}, ${tenantId}, ${userId}, ${model}, ${EMBEDDING_DIM}, ${vecLiteral}::vector, CURRENT_TIMESTAMP)
    ON CONFLICT ("tenantId", "userId", "model")
    DO UPDATE SET
      "centroid" = ${vecLiteral}::vector,
      "updatedAt" = CURRENT_TIMESTAMP
  `;

  return normalized;
}

export async function getUserCentroid(
  tenantId: string,
  userId: string,
  model = DEFAULT_EMBEDDING_MODEL
): Promise<number[] | null> {
  const rows = await prisma.$queryRaw<Array<{ vec_text: string }>>`
    SELECT "centroid"::text AS "vec_text"
    FROM "UserSemanticProfile"
    WHERE "tenantId" = ${tenantId}
      AND "userId" = ${userId}
      AND "model" = ${model}
    LIMIT 1
  `;

  if (rows[0]?.vec_text) {
    return parseVectorText(rows[0].vec_text);
  }

  return computeAndSaveUserCentroid(tenantId, userId, model);
}
