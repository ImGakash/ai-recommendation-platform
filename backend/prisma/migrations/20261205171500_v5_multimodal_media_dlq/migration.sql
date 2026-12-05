-- AlterTable EmbeddingJob: add result and deadLetteredAt for DLQ
ALTER TABLE "EmbeddingJob" ADD COLUMN IF NOT EXISTS "result" JSONB;
ALTER TABLE "EmbeddingJob" ADD COLUMN IF NOT EXISTS "deadLetteredAt" TIMESTAMP(3);

-- CreateTable MediaAsset
CREATE TABLE IF NOT EXISTS "MediaAsset" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "modality" TEXT NOT NULL,
    "entityId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "MediaAsset_tenantId_storageKey_key" ON "MediaAsset"("tenantId", "storageKey");
CREATE INDEX IF NOT EXISTS "MediaAsset_tenantId_createdAt_idx" ON "MediaAsset"("tenantId", "createdAt");

DO $$ BEGIN
    ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
