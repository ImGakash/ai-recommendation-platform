import type { SearchHit, SearchResult } from "@ai-platform/shared";
import prisma from "../lib/prisma";
import { AppError } from "../lib/errors";
import { embedEntityIfChanged, embedText } from "./embedding.service";
import {
  DEFAULT_EMBEDDING_MODEL,
  searchSimilarByVector,
} from "./vectorStore.service";

async function hydrateHits(
  tenantId: string,
  hits: Array<{ entityId: string; similarity: number }>,
  limit: number
): Promise<SearchHit[]> {
  if (hits.length === 0) return [];
  const entityIds = hits.map((h) => h.entityId);
  const entities = await prisma.entity.findMany({
    where: { tenantId, entityId: { in: entityIds } },
  });
  const byId = new Map(entities.map((e) => [e.entityId, e]));

  const items: SearchHit[] = [];
  for (const h of hits) {
    if (items.length >= limit) break;
    const entity = byId.get(h.entityId);
    if (!entity) continue;
    items.push({
      id: entity.id,
      entityId: entity.entityId,
      title: entity.title,
      category: entity.category,
      similarity: Math.round(Number(h.similarity) * 10_000) / 10_000,
      metadata: (entity.metadata as Record<string, unknown> | null) ?? null,
    });
  }
  return items;
}

export async function semanticSearch(
  tenantId: string,
  query: string,
  limit = 10,
  model = DEFAULT_EMBEDDING_MODEL
): Promise<SearchResult> {
  const queryVector = await embedText(query);
  const hits = await searchSimilarByVector({
    tenantId,
    model,
    queryVector,
    limit,
  });
  const items = await hydrateHits(tenantId, hits, limit);
  return { items };
}

export async function findSimilarEntities(
  tenantId: string,
  entityId: string,
  limit = 10,
  model = DEFAULT_EMBEDDING_MODEL
): Promise<SearchResult> {
  const entity = await prisma.entity.findUnique({
    where: { tenantId_entityId: { tenantId, entityId } },
  });
  if (!entity) {
    throw new AppError(404, "ENTITY_NOT_FOUND", `Entity "${entityId}" not found`);
  }

  await embedEntityIfChanged(tenantId, entity, model);

  const vecRows = await prisma.$queryRaw<Array<{ vec_text: string }>>`
    SELECT "embedding"::text AS "vec_text"
    FROM "EntityEmbedding"
    WHERE "tenantId" = ${tenantId}
      AND "entityId" = ${entityId}
      AND "model" = ${model}
    LIMIT 1
  `;

  const rawText = vecRows[0]?.vec_text;
  if (!rawText) {
    return { items: [] };
  }

  const queryVector = rawText
    .replace(/^\[|\]$/g, "")
    .split(",")
    .map(Number);

  const hits = await searchSimilarByVector({
    tenantId,
    model,
    queryVector,
    limit: limit + 1,
  });

  const filtered = hits.filter((h) => h.entityId !== entityId);
  const items = await hydrateHits(tenantId, filtered, limit);
  return { items };
}
