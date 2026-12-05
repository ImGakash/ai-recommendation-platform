import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { EventType } from "@ai-platform/shared";
import { computeDwellMultiplier } from "../utils/scoring";

export interface SessionDeltaOptions {
  eventWeights: Record<EventType, number>;
  sessionHalfLifeMinutes: number;
  dwellSeconds?: number;
  now?: Date;
}

export async function upsertSessionAndProfile(
  tx: Prisma.TransactionClient,
  tenantId: string,
  userId: string,
  sessionId: string,
  category: string,
  eventType: EventType,
  options: SessionDeltaOptions
) {
  const now = options.now ?? new Date();
  const baseWeight = options.eventWeights[eventType] ?? 0;
  const effectiveWeight = baseWeight * computeDwellMultiplier(options.dwellSeconds);

  await tx.session.upsert({
    where: {
      tenantId_sessionId: {
        tenantId,
        sessionId,
      },
    },
    update: {
      lastSeenAt: now,
    },
    create: {
      tenantId,
      sessionId,
      userId,
      startedAt: now,
      lastSeenAt: now,
    },
  });

  const id = randomUUID();
  await tx.$executeRaw`
    INSERT INTO "SessionProfile" ("id", "tenantId", "sessionId", "category", "score", "decayedAt", "updatedAt")
    VALUES (${id}, ${tenantId}, ${sessionId}, ${category}, ${effectiveWeight}, ${now}, CURRENT_TIMESTAMP)
    ON CONFLICT ("tenantId", "sessionId", "category")
    DO UPDATE SET
      "score" = (
        "SessionProfile"."score" * POWER(2.0, -GREATEST(0.0, EXTRACT(EPOCH FROM (${now}::timestamptz - "SessionProfile"."decayedAt")) / 60.0) / ${options.sessionHalfLifeMinutes})
      ) + ${effectiveWeight},
      "decayedAt" = ${now},
      "updatedAt" = CURRENT_TIMESTAMP
  `;
}
