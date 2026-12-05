import prisma from "../lib/prisma";

export interface MinedCooccurrence {
  entityIdA: string;
  entityIdB: string;
  count: number;
  lift: number;
}

export interface MinedTransition {
  fromCategory: string;
  toCategory: string;
  count: number;
  prob: number;
}

export interface SessionEventRow {
  sessionId: string | null;
  entityId: string;
  category: string;
  createdAt: Date;
}

export function computeMiningStats(events: SessionEventRow[]): {
  cooccurrences: MinedCooccurrence[];
  transitions: MinedTransition[];
} {
  const bySession = new Map<string, SessionEventRow[]>();
  for (const e of events) {
    if (!e.sessionId) continue;
    const list = bySession.get(e.sessionId) ?? [];
    list.push(e);
    bySession.set(e.sessionId, list);
  }

  const totalSessions = bySession.size;
  if (totalSessions === 0) {
    return { cooccurrences: [], transitions: [] };
  }

  const entityFreq = new Map<string, number>();
  const pairCounts = new Map<string, number>();
  const transitionCounts = new Map<string, number>();
  const fromTotals = new Map<string, number>();

  for (const sessionEvents of bySession.values()) {
    sessionEvents.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

    // Unique entities in this session for co-occurrence & lift
    const uniqueEntities = [...new Set(sessionEvents.map((e) => e.entityId))];
    for (const ent of uniqueEntities) {
      entityFreq.set(ent, (entityFreq.get(ent) ?? 0) + 1);
    }

    for (let i = 0; i < uniqueEntities.length; i++) {
      for (let j = i + 1; j < uniqueEntities.length; j++) {
        const a = uniqueEntities[i]!;
        const b = uniqueEntities[j]!;
        const keyAB = `${a}\0${b}`;
        const keyBA = `${b}\0${a}`;
        pairCounts.set(keyAB, (pairCounts.get(keyAB) ?? 0) + 1);
        pairCounts.set(keyBA, (pairCounts.get(keyBA) ?? 0) + 1);
      }
    }

    // Consecutive distinct-category transitions in this session
    for (let i = 1; i < sessionEvents.length; i++) {
      const prevCat = sessionEvents[i - 1]!.category;
      const currCat = sessionEvents[i]!.category;
      if (prevCat === currCat) continue;

      const tKey = `${prevCat}\0${currCat}`;
      transitionCounts.set(tKey, (transitionCounts.get(tKey) ?? 0) + 1);
      fromTotals.set(prevCat, (fromTotals.get(prevCat) ?? 0) + 1);
    }
  }

  const cooccurrences: MinedCooccurrence[] = [];
  for (const [key, count] of pairCounts.entries()) {
    const [entityIdA, entityIdB] = key.split("\0") as [string, string];
    const freqA = entityFreq.get(entityIdA) ?? 1;
    const freqB = entityFreq.get(entityIdB) ?? 1;
    const lift = (count * totalSessions) / (freqA * freqB);
    cooccurrences.push({ entityIdA, entityIdB, count, lift });
  }

  const transitions: MinedTransition[] = [];
  for (const [key, count] of transitionCounts.entries()) {
    const [fromCategory, toCategory] = key.split("\0") as [string, string];
    const totalFrom = fromTotals.get(fromCategory) ?? 1;
    transitions.push({
      fromCategory,
      toCategory,
      count,
      prob: count / totalFrom,
    });
  }

  return { cooccurrences, transitions };
}

export async function mineTenantSessions(tenantId: string) {
  const events = await prisma.event.findMany({
    where: {
      tenantId,
      sessionId: { not: null },
    },
    orderBy: { createdAt: "asc" },
    select: {
      sessionId: true,
      entityId: true,
      category: true,
      createdAt: true,
    },
  });

  const { cooccurrences, transitions } = computeMiningStats(events);

  await prisma.$transaction(
    async (tx) => {
      await tx.entityCooccurrence.deleteMany({ where: { tenantId } });
      await tx.categoryTransition.deleteMany({ where: { tenantId } });

      if (cooccurrences.length > 0) {
        await tx.entityCooccurrence.createMany({
          data: cooccurrences.map((c) => ({ tenantId, ...c })),
        });
      }

      if (transitions.length > 0) {
        await tx.categoryTransition.createMany({
          data: transitions.map((t) => ({ tenantId, ...t })),
        });
      }
    },
    { maxWait: 30_000, timeout: 60_000 }
  );

  return {
    tenantId,
    cooccurrenceCount: cooccurrences.length,
    transitionCount: transitions.length,
  };
}

export async function mineAllTenants() {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  const results = [];
  for (const t of tenants) {
    results.push(await mineTenantSessions(t.id));
  }
  return results;
}
