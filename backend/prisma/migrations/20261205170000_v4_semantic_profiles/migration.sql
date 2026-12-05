-- CreateTable UserSemanticProfile
CREATE TABLE IF NOT EXISTS "UserSemanticProfile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "dim" INTEGER NOT NULL,
    "centroid" vector(384) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserSemanticProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "UserSemanticProfile_tenantId_userId_model_key" ON "UserSemanticProfile"("tenantId", "userId", "model");
CREATE INDEX IF NOT EXISTS "UserSemanticProfile_tenantId_userId_idx" ON "UserSemanticProfile"("tenantId", "userId");

DO $$ BEGIN
    ALTER TABLE "UserSemanticProfile" ADD CONSTRAINT "UserSemanticProfile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
