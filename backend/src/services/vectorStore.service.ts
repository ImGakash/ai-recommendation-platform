import { randomUUID } from "node:crypto";
import prisma from "../lib/prisma";

export const EMBEDDING_DIM = 384;
export const DEFAULT_EMBEDDING_MODEL =
  process.env.PROVIDER_MODE === "local" || !process.env.EMBEDDING_API_URL
    ? "local-text-384"
    : process.env.EMBEDDING_MODEL || "jina-embeddings-v5-text-small";

function formatVectorLiteral(vector: number[]): string {
  if (vector.length !== EMBEDDING_DIM) {
    throw new Error(
      `Embedding dimension mismatch: expected ${EMBEDDING_DIM}, got ${vector.length}`
    );
  }
  return `[${vector.join(",")}]`;
}

export async function upsertEntityEmbedding(params: {
  tenantId: string;
  entityId: string;
  model?: string;
  sourceHash: string;
  vector: number[];
}) {
  const model = params.model ?? DEFAULT_EMBEDDING_MODEL;
  const vecLiteral = formatVectorLiteral(params.vector);
  const id = randomUUID();

  await prisma.$executeRaw`
    INSERT INTO "EntityEmbedding" ("id", "tenantId", "entityId", "model", "dim", "sourceHash", "embedding", "embeddedAt")
    VALUES (${id}, ${params.tenantId}, ${params.entityId}, ${model}, ${EMBEDDING_DIM}, ${params.sourceHash}, ${vecLiteral}::vector, CURRENT_TIMESTAMP)
    ON CONFLICT ("tenantId", "entityId", "model")
    DO UPDATE SET
      "sourceHash" = ${params.sourceHash},
      "embedding" = ${vecLiteral}::vector,
      "embeddedAt" = CURRENT_TIMESTAMP
  `;
}

export interface VectorSearchHit {
  entityId: string;
  similarity: number;
}

export async function searchSimilarByVector(params: {
  tenantId: string;
  model?: string;
  queryVector: number[];
  limit?: number;
}): Promise<VectorSearchHit[]> {
  const model = params.model ?? DEFAULT_EMBEDDING_MODEL;
  const vecLiteral = formatVectorLiteral(params.queryVector);
  const limit = params.limit ?? 20;

  return prisma.$queryRaw<VectorSearchHit[]>`
    SELECT
      "entityId",
      1 - ("embedding" <=> ${vecLiteral}::vector) AS "similarity"
    FROM "EntityEmbedding"
    WHERE "tenantId" = ${params.tenantId}
      AND "model" = ${model}
    ORDER BY "embedding" <=> ${vecLiteral}::vector ASC
    LIMIT ${limit}
  `;
}
