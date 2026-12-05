-- AlterTable Event: add optional dwellSeconds for replayability
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "dwellSeconds" DOUBLE PRECISION;

-- AlterTable Entity: add popularity and freshness columns
ALTER TABLE "Entity" ADD COLUMN IF NOT EXISTS "viewCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Entity" ADD COLUMN IF NOT EXISTS "conversionCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Entity" ADD COLUMN IF NOT EXISTS "popularityScore" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Entity" ADD COLUMN IF NOT EXISTS "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable Profile: convert score to DOUBLE PRECISION and add decay/count timestamps
ALTER TABLE "Profile" ALTER COLUMN "score" TYPE DOUBLE PRECISION USING "score"::DOUBLE PRECISION;
ALTER TABLE "Profile" ALTER COLUMN "score" SET DEFAULT 0;
ALTER TABLE "Profile" ADD COLUMN IF NOT EXISTS "eventCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Profile" ADD COLUMN IF NOT EXISTS "lastEventAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Profile" ADD COLUMN IF NOT EXISTS "decayedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable RecommendationLog
CREATE TABLE IF NOT EXISTS "RecommendationLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "rank" INTEGER NOT NULL,
    "signals" JSONB NOT NULL,
    "servedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecommendationLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "RecommendationLog_tenantId_userId_servedAt_idx" ON "RecommendationLog"("tenantId", "userId", "servedAt");

DO $$ BEGIN
    ALTER TABLE "RecommendationLog" ADD CONSTRAINT "RecommendationLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
