import prisma from "../src/lib/prisma";
import { parseTenantSettings } from "../src/services/tenantSettings.service";
import { computeAndSaveUserCentroid } from "../src/services/semanticProfile.service";
import { computeDecayFactor, computeDwellMultiplier } from "../src/utils/scoring";

export async function rebuildAllProfiles(referenceNow = new Date()) {
  const [tenants, events] = await Promise.all([
    prisma.tenant.findMany({ select: { id: true, settings: true } }),
    prisma.event.findMany({ orderBy: { createdAt: "asc" } }),
  ]);

  const settingsByTenant = new Map(
    tenants.map((t) => [t.id, parseTenantSettings(t.settings)])
  );

  const totals = new Map<
    string,
    {
      tenantId: string;
      userId: string;
      category: string;
      score: number;
      eventCount: number;
      lastEventAt: Date;
      decayedAt: Date;
    }
  >();

  for (const e of events) {
    const settings = settingsByTenant.get(e.tenantId) ?? parseTenantSettings({});
    const weight =
      settings.eventWeights[e.eventType as keyof typeof settings.eventWeights] ?? 0;

    const meta = (e.metadata && typeof e.metadata === "object"
      ? e.metadata
      : {}) as Record<string, unknown>;
    const dwellSeconds =
      e.dwellSeconds ?? (typeof meta.dwellSeconds === "number" ? meta.dwellSeconds : undefined);

    const effectiveWeight = weight * computeDwellMultiplier(dwellSeconds);
    const ageDays = Math.max(
      0,
      (referenceNow.getTime() - e.createdAt.getTime()) / (1000 * 60 * 60 * 24)
    );
    const decayedContribution =
      effectiveWeight * computeDecayFactor(ageDays, settings.halfLifeDays);

    const key = `${e.tenantId}|${e.userId}|${e.category}`;
    const row = totals.get(key) ?? {
      tenantId: e.tenantId,
      userId: e.userId,
      category: e.category,
      score: 0,
      eventCount: 0,
      lastEventAt: e.createdAt,
      decayedAt: referenceNow,
    };

    row.score += decayedContribution;
    row.eventCount += 1;
    if (e.createdAt > row.lastEventAt) {
      row.lastEventAt = e.createdAt;
    }
    totals.set(key, row);
  }

  await prisma.$transaction(async (tx) => {
    await tx.profile.deleteMany({});
    if (totals.size > 0) {
      await tx.profile.createMany({ data: [...totals.values()] });
    }
  });

  // Also recompute semantic user centroids (V4 §10.4.5)
  const userPairs = new Set<string>();
  for (const e of events) {
    userPairs.add(`${e.tenantId}\0${e.userId}`);
  }
  let centroidCount = 0;
  for (const pair of userPairs) {
    const [tId, uId] = pair.split("\0") as [string, string];
    const c = await computeAndSaveUserCentroid(tId, uId);
    if (c) centroidCount += 1;
  }

  return { profileCount: totals.size, eventCount: events.length, centroidCount };
}

if (require.main === module) {
  rebuildAllProfiles()
    .then(async (res) => {
      console.log(`Rebuilt ${res.profileCount} profile rows from ${res.eventCount} events.`);
      await prisma.$disconnect();
    })
    .catch(async (err) => {
      console.error(err);
      await prisma.$disconnect();
      process.exit(1);
    });
}
