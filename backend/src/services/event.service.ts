import type { Prisma } from "@prisma/client";
import type { EventInput } from "@ai-platform/shared";
import prisma from "../lib/prisma";
import { applyProfileDelta } from "./profile.service";
import { upsertSessionAndProfile } from "./session.service";
import { getTenantSettings } from "./tenantSettings.service";

export async function processEvent(tenantId: string, input: EventInput) {
  const settings = await getTenantSettings(tenantId);
  const dwellSeconds =
    input.dwellSeconds ??
    (typeof input.metadata?.dwellSeconds === "number"
      ? input.metadata.dwellSeconds
      : undefined);

  const now = new Date();
  const weight = settings.eventWeights[input.eventType] ?? 0;

  return prisma.$transaction(
    async (tx) => {
      const event = await tx.event.create({
        data: {
          tenantId,
          userId: input.userId,
          ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
          eventType: input.eventType,
          entityId: input.entityId,
          category: input.category,
          ...(dwellSeconds !== undefined ? { dwellSeconds } : {}),
          ...(input.metadata !== undefined
            ? { metadata: input.metadata as Prisma.InputJsonValue }
            : {}),
        },
      });

      await applyProfileDelta(tx, tenantId, input.userId, input.category, input.eventType, {
        eventWeights: settings.eventWeights,
        halfLifeDays: settings.halfLifeDays,
        ...(dwellSeconds !== undefined ? { dwellSeconds } : {}),
        now,
      });

      if (input.sessionId) {
        await upsertSessionAndProfile(
          tx,
          tenantId,
          input.userId,
          input.sessionId,
          input.category,
          input.eventType,
          {
            eventWeights: settings.eventWeights,
            sessionHalfLifeMinutes: settings.sessionHalfLifeMinutes,
            ...(dwellSeconds !== undefined ? { dwellSeconds } : {}),
            now,
          }
        );
      }

      await tx.entity.updateMany({
        where: { tenantId, entityId: input.entityId },
        data:
          input.eventType === "purchase"
            ? {
                conversionCount: { increment: 1 },
                popularityScore: { increment: weight },
              }
            : {
                viewCount: { increment: 1 },
                popularityScore: { increment: weight },
              },
      });

      return event;
    },
    { maxWait: 30_000, timeout: 60_000 }
  );
}
