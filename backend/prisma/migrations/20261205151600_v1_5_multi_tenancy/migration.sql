-- CreateTable
CREATE TABLE IF NOT EXISTS "Tenant" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "apiKeyHash" TEXT NOT NULL,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Tenant_apiKeyHash_key" ON "Tenant"("apiKeyHash");

-- Backfill Tenant rows from existing Event and Entity tenantIds
INSERT INTO "Tenant" ("id", "name", "apiKeyHash")
SELECT DISTINCT
    t."tenantId",
    t."tenantId",
    encode(sha256(convert_to(t."tenantId", 'UTF8')), 'hex')
FROM (
    SELECT "tenantId" FROM "Event"
    UNION
    SELECT "tenantId" FROM "Entity"
) t
ON CONFLICT ("apiKeyHash") DO NOTHING;

-- AlterTable Entity: add updatedAt, replace global unique with composite [tenantId, entityId]
ALTER TABLE "Entity" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
DROP INDEX IF EXISTS "Entity_entityId_key";
CREATE UNIQUE INDEX IF NOT EXISTS "Entity_tenantId_entityId_key" ON "Entity"("tenantId", "entityId");
CREATE INDEX IF NOT EXISTS "Entity_tenantId_category_idx" ON "Entity"("tenantId", "category");

DO $$ BEGIN
    ALTER TABLE "Entity" ADD CONSTRAINT "Entity_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- AlterTable Event: add indexes and FK to Tenant
CREATE INDEX IF NOT EXISTS "Event_tenantId_userId_createdAt_idx" ON "Event"("tenantId", "userId", "createdAt");
CREATE INDEX IF NOT EXISTS "Event_tenantId_entityId_idx" ON "Event"("tenantId", "entityId");

DO $$ BEGIN
    ALTER TABLE "Event" ADD CONSTRAINT "Event_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- AlterTable Profile: drop old global unique first, add tenantId, rebuild from Event grouped by tenantId, set NOT NULL, add composite unique & index
DROP INDEX IF EXISTS "Profile_userId_category_key";
ALTER TABLE "Profile" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
DELETE FROM "Profile";
INSERT INTO "Profile" ("id", "tenantId", "userId", "category", "score", "updatedAt")
SELECT
    gen_random_uuid()::text,
    "tenantId",
    "userId",
    "category",
    COALESCE(SUM(
        CASE "eventType"
            WHEN 'view' THEN 1
            WHEN 'click' THEN 3
            WHEN 'save' THEN 5
            WHEN 'purchase' THEN 10
            ELSE 0
        END
    ), 0)::integer,
    CURRENT_TIMESTAMP
FROM "Event"
GROUP BY "tenantId", "userId", "category";

ALTER TABLE "Profile" ALTER COLUMN "tenantId" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "Profile_tenantId_userId_category_key" ON "Profile"("tenantId", "userId", "category");
CREATE INDEX IF NOT EXISTS "Profile_tenantId_userId_score_idx" ON "Profile"("tenantId", "userId", "score");

DO $$ BEGIN
    ALTER TABLE "Profile" ADD CONSTRAINT "Profile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
