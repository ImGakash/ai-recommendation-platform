-- Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateTable EntityEmbedding
CREATE TABLE IF NOT EXISTS "EntityEmbedding" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "dim" INTEGER NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "embedding" vector(384) NOT NULL,
    "embeddedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EntityEmbedding_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EntityEmbedding_tenantId_entityId_model_key" ON "EntityEmbedding"("tenantId", "entityId", "model");
CREATE INDEX IF NOT EXISTS "EntityEmbedding_tenantId_model_idx" ON "EntityEmbedding"("tenantId", "model");
CREATE INDEX IF NOT EXISTS "EntityEmbedding_embedding_hnsw_idx" ON "EntityEmbedding" USING hnsw ("embedding" vector_cosine_ops);

DO $$ BEGIN
    ALTER TABLE "EntityEmbedding" ADD CONSTRAINT "EntityEmbedding_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable EmbeddingJob (Postgres job queue for polling worker)
CREATE TABLE IF NOT EXISTS "EmbeddingJob" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "lastError" TEXT,
    "runAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmbeddingJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "EmbeddingJob_status_runAfter_idx" ON "EmbeddingJob"("status", "runAfter");
CREATE INDEX IF NOT EXISTS "EmbeddingJob_tenantId_status_idx" ON "EmbeddingJob"("tenantId", "status");

DO $$ BEGIN
    ALTER TABLE "EmbeddingJob" ADD CONSTRAINT "EmbeddingJob_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
