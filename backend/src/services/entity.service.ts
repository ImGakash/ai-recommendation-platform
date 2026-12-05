import type { Prisma } from "@prisma/client";
import type { EntityInput } from "@ai-platform/shared";
import prisma from "../lib/prisma";
import { enqueueJob } from "./jobWorker.service";
import { DEFAULT_EMBEDDING_MODEL } from "./vectorStore.service";

export async function upsertEntity(tenantId: string, data: EntityInput) {
  const metadataField =
    data.metadata !== undefined
      ? { metadata: data.metadata as Prisma.InputJsonValue }
      : {};
  const publishedAtField =
    data.publishedAt !== undefined
      ? { publishedAt: new Date(data.publishedAt) }
      : {};

  const entity = await prisma.entity.upsert({
    where: {
      tenantId_entityId: {
        tenantId,
        entityId: data.entityId,
      },
    },
    update: {
      title: data.title,
      category: data.category,
      ...publishedAtField,
      ...metadataField,
    },
    create: {
      tenantId,
      entityId: data.entityId,
      title: data.title,
      category: data.category,
      ...publishedAtField,
      ...metadataField,
    },
  });

  await enqueueJob(tenantId, "embed_entity", {
    entityId: entity.entityId,
    model: DEFAULT_EMBEDDING_MODEL,
  });

  return entity;
}

export async function bulkUpsertEntities(tenantId: string, entities: EntityInput[]) {
  const saved = await prisma.$transaction(
    async (tx) => {
      const results = [];
      for (const item of entities) {
        const metadataField =
          item.metadata !== undefined
            ? { metadata: item.metadata as Prisma.InputJsonValue }
            : {};
        const publishedAtField =
          item.publishedAt !== undefined
            ? { publishedAt: new Date(item.publishedAt) }
            : {};

        results.push(
          await tx.entity.upsert({
            where: {
              tenantId_entityId: {
                tenantId,
                entityId: item.entityId,
              },
            },
            update: {
              title: item.title,
              category: item.category,
              ...publishedAtField,
              ...metadataField,
            },
            create: {
              tenantId,
              entityId: item.entityId,
              title: item.title,
              category: item.category,
              ...publishedAtField,
              ...metadataField,
            },
          })
        );
      }
      return results;
    },
    { maxWait: 30_000, timeout: 60_000 }
  );

  for (const entity of saved) {
    await enqueueJob(tenantId, "embed_entity", {
      entityId: entity.entityId,
      model: DEFAULT_EMBEDDING_MODEL,
    });
  }

  return saved;
}

export async function getAllEntities(
  tenantId: string,
  limit = 50,
  cursor?: string
) {
  const rows = await prisma.entity.findMany({
    where: { tenantId },
    orderBy: { id: "asc" },
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore ? (items[items.length - 1]?.id ?? null) : null;

  return { items, nextCursor };
}
