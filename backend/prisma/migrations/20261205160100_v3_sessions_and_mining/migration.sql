-- AlterTable Event: add nullable sessionId + index
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "sessionId" TEXT;
CREATE INDEX IF NOT EXISTS "Event_tenantId_sessionId_createdAt_idx" ON "Event"("tenantId", "sessionId", "createdAt");

-- CreateTable Session
CREATE TABLE IF NOT EXISTS "Session" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Session_tenantId_sessionId_key" ON "Session"("tenantId", "sessionId");
CREATE INDEX IF NOT EXISTS "Session_tenantId_userId_lastSeenAt_idx" ON "Session"("tenantId", "userId", "lastSeenAt");

DO $$ BEGIN
    ALTER TABLE "Session" ADD CONSTRAINT "Session_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable SessionProfile
CREATE TABLE IF NOT EXISTS "SessionProfile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "decayedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SessionProfile_tenantId_sessionId_category_key" ON "SessionProfile"("tenantId", "sessionId", "category");
CREATE INDEX IF NOT EXISTS "SessionProfile_tenantId_sessionId_score_idx" ON "SessionProfile"("tenantId", "sessionId", "score");

DO $$ BEGIN
    ALTER TABLE "SessionProfile" ADD CONSTRAINT "SessionProfile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable EntityCooccurrence
CREATE TABLE IF NOT EXISTS "EntityCooccurrence" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "entityIdA" TEXT NOT NULL,
    "entityIdB" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "lift" DOUBLE PRECISION NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EntityCooccurrence_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EntityCooccurrence_tenantId_entityIdA_entityIdB_key" ON "EntityCooccurrence"("tenantId", "entityIdA", "entityIdB");
CREATE INDEX IF NOT EXISTS "EntityCooccurrence_tenantId_entityIdA_lift_idx" ON "EntityCooccurrence"("tenantId", "entityIdA", "lift");

DO $$ BEGIN
    ALTER TABLE "EntityCooccurrence" ADD CONSTRAINT "EntityCooccurrence_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable CategoryTransition
CREATE TABLE IF NOT EXISTS "CategoryTransition" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "fromCategory" TEXT NOT NULL,
    "toCategory" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "prob" DOUBLE PRECISION NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CategoryTransition_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CategoryTransition_tenantId_fromCategory_toCategory_key" ON "CategoryTransition"("tenantId", "fromCategory", "toCategory");
CREATE INDEX IF NOT EXISTS "CategoryTransition_tenantId_fromCategory_prob_idx" ON "CategoryTransition"("tenantId", "fromCategory", "prob");

DO $$ BEGIN
    ALTER TABLE "CategoryTransition" ADD CONSTRAINT "CategoryTransition_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
