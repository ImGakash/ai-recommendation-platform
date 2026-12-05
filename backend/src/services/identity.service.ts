import prisma from "../lib/prisma";

export async function aliasUserIdentity(
  tenantId: string,
  previousId: string,
  userId: string
) {
  if (previousId === userId) {
    return { mergedEvents: 0, mergedProfiles: 0 };
  }

  return prisma.$transaction(
    async (tx) => {
      const evRes = await tx.event.updateMany({
        where: { tenantId, userId: previousId },
        data: { userId },
      });

      await tx.session.updateMany({
        where: { tenantId, userId: previousId },
        data: { userId },
      });

      await tx.recommendationLog.updateMany({
        where: { tenantId, userId: previousId },
        data: { userId },
      });

      const oldProfiles = await tx.profile.findMany({
        where: { tenantId, userId: previousId },
      });

      let mergedProfiles = 0;
      for (const oldP of oldProfiles) {
        await tx.profile.upsert({
          where: {
            tenantId_userId_category: {
              tenantId,
              userId,
              category: oldP.category,
            },
          },
          update: {
            score: { increment: oldP.score },
            eventCount: { increment: oldP.eventCount },
          },
          create: {
            tenantId,
            userId,
            category: oldP.category,
            score: oldP.score,
            eventCount: oldP.eventCount,
            lastEventAt: oldP.lastEventAt,
            decayedAt: oldP.decayedAt,
          },
        });
        mergedProfiles += 1;
      }

      if (oldProfiles.length > 0) {
        await tx.profile.deleteMany({
          where: { tenantId, userId: previousId },
        });
      }

      return { mergedEvents: evRes.count, mergedProfiles };
    },
    { maxWait: 30_000, timeout: 60_000 }
  );
}
