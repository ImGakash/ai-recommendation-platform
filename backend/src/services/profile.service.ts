import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { EventType } from "@ai-platform/shared";
import prisma from "../lib/prisma";
import { computeDwellMultiplier } from "../utils/scoring";

export interface ProfileDeltaOptions {
  eventWeights: Record<EventType, number>;
  halfLifeDays: number;
  dwellSeconds?: number;
  now?: Date;
}

export async function applyProfileDelta(
  tx: Prisma.TransactionClient,
  tenantId: string,
  userId: string,
  category: string,
  eventType: EventType,
  options: ProfileDeltaOptions
) {
  const baseWeight = options.eventWeights[eventType] ?? 0;
  const dwellMultiplier = computeDwellMultiplier(options.dwellSeconds);
  const effectiveWeight = baseWeight * dwellMultiplier;
  const now = options.now ?? new Date();
  const id = randomUUID();

  await tx.$executeRaw`
    INSERT INTO "Profile" ("id", "tenantId", "userId", "category", "score", "eventCount", "lastEventAt", "decayedAt", "updatedAt")
    VALUES (${id}, ${tenantId}, ${userId}, ${category}, ${effectiveWeight}, 1, ${now}, ${now}, CURRENT_TIMESTAMP)
    ON CONFLICT ("tenantId", "userId", "category")
    DO UPDATE SET
      "score" = (
        "Profile"."score" * POWER(2.0, -GREATEST(0.0, EXTRACT(EPOCH FROM (${now}::timestamptz - "Profile"."decayedAt")) / 86400.0) / ${options.halfLifeDays})
      ) + ${effectiveWeight},
      "eventCount" = "Profile"."eventCount" + 1,
      "lastEventAt" = ${now},
      "decayedAt" = ${now},
      "updatedAt" = CURRENT_TIMESTAMP
  `;
}

export async function getUserProfiles(tenantId: string, userId: string) {
  return prisma.profile.findMany({
    where: { tenantId, userId },
    orderBy: { score: "desc" },
  });
}
