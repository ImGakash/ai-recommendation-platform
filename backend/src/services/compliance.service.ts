import { randomBytes } from "node:crypto";
import prisma from "../lib/prisma";
import { hashApiKey } from "../middleware/tenant";
import { recordAuditLog } from "./audit.service";

export async function exportUserData(
  tenantId: string,
  userId: string,
  actorKeyType: string
) {
  const [events, profiles, sessions, recommendationLogs] = await Promise.all([
    prisma.event.findMany({ where: { tenantId, userId }, orderBy: { createdAt: "asc" } }),
    prisma.profile.findMany({ where: { tenantId, userId } }),
    prisma.session.findMany({ where: { tenantId, userId } }),
    prisma.recommendationLog.findMany({
      where: { tenantId, userId },
      orderBy: { servedAt: "asc" },
    }),
  ]);

  await recordAuditLog({
    tenantId,
    actorKeyType,
    action: "USER_DATA_EXPORT",
    targetId: userId,
    metadata: {
      eventCount: events.length,
      profileCount: profiles.length,
    },
  });

  return { userId, events, profiles, sessions, recommendationLogs };
}

export async function eraseUserData(
  tenantId: string,
  userId: string,
  actorKeyType: string
) {
  const result = await prisma.$transaction(
    async (tx) => {
      const sessions = await tx.session.findMany({
        where: { tenantId, userId },
        select: { sessionId: true },
      });
      const sessionIds = sessions.map((s) => s.sessionId);

      if (sessionIds.length > 0) {
        await tx.sessionProfile.deleteMany({
          where: { tenantId, sessionId: { in: sessionIds } },
        });
      }

      const [logs, semanticProfiles, deletedSessions, events, profiles] =
        await Promise.all([
          tx.recommendationLog.deleteMany({ where: { tenantId, userId } }),
          tx.userSemanticProfile.deleteMany({ where: { tenantId, userId } }),
          tx.session.deleteMany({ where: { tenantId, userId } }),
          tx.event.deleteMany({ where: { tenantId, userId } }),
          tx.profile.deleteMany({ where: { tenantId, userId } }),
        ]);

      return {
        deletedEvents: events.count,
        deletedProfiles: profiles.count,
        deletedSessions: deletedSessions.count,
        deletedSemanticProfiles: semanticProfiles.count,
        deletedRecommendationLogs: logs.count,
      };
    },
    { maxWait: 30_000, timeout: 60_000 }
  );

  await recordAuditLog({
    tenantId,
    actorKeyType,
    action: "USER_DATA_ERASURE",
    targetId: userId,
    metadata: result,
  });

  return { erased: true, userId, ...result };
}

export async function rotateTenantKeys(tenantId: string, actorKeyType: string) {
  const secretKey = `ak_live_${randomBytes(24).toString("hex")}`;
  const publishableKey = `pk_live_${randomBytes(24).toString("hex")}`;
  const tokenSecret = randomBytes(32).toString("hex");

  await prisma.tenant.update({
    where: { id: tenantId },
    data: {
      apiKeyHash: hashApiKey(secretKey),
      publishableKeyHash: hashApiKey(publishableKey),
      tokenSecret,
    },
  });

  await recordAuditLog({
    tenantId,
    actorKeyType,
    action: "API_KEYS_ROTATED",
  });

  return { secretKey, publishableKey };
}
