-- AlterTable Tenant: add publishableKeyHash and tokenSecret
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "publishableKeyHash" TEXT;
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "tokenSecret" TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS "Tenant_publishableKeyHash_key" ON "Tenant"("publishableKeyHash");

-- AlterTable RecommendationLog: add algorithmVersion, experimentId, variant for attribution
ALTER TABLE "RecommendationLog" ADD COLUMN IF NOT EXISTS "algorithmVersion" TEXT NOT NULL DEFAULT 'v6';
ALTER TABLE "RecommendationLog" ADD COLUMN IF NOT EXISTS "experimentId" TEXT;
ALTER TABLE "RecommendationLog" ADD COLUMN IF NOT EXISTS "variant" TEXT;
CREATE INDEX IF NOT EXISTS "RecommendationLog_tenantId_algorithmVersion_servedAt_idx" ON "RecommendationLog"("tenantId", "algorithmVersion", "servedAt");

-- CreateTable Experiment
CREATE TABLE IF NOT EXISTS "Experiment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "variants" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Experiment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Experiment_tenantId_name_key" ON "Experiment"("tenantId", "name");

DO $$ BEGIN
    ALTER TABLE "Experiment" ADD CONSTRAINT "Experiment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable AuditLog
CREATE TABLE IF NOT EXISTS "AuditLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "actorKeyType" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AuditLog_tenantId_createdAt_idx" ON "AuditLog"("tenantId", "createdAt");

DO $$ BEGIN
    ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
