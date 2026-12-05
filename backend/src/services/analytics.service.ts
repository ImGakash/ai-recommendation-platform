import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import prisma from "../lib/prisma";

export interface ExperimentVariant {
  name: string;
  weight: number;
  algorithmVersion: string;
}

export function assignVariant(
  userId: string,
  experimentId: string,
  variants: ExperimentVariant[]
): ExperimentVariant | null {
  if (variants.length === 0) return null;
  const hashHex = createHash("sha256")
    .update(`${userId}:${experimentId}`)
    .digest("hex");
  const bucket = parseInt(hashHex.slice(0, 8), 16) % 100;

  let cumulative = 0;
  for (const v of variants) {
    cumulative += v.weight;
    if (bucket < cumulative) return v;
  }
  return variants[variants.length - 1] ?? null;
}

export async function createExperiment(
  tenantId: string,
  name: string,
  variants: ExperimentVariant[]
) {
  return prisma.experiment.create({
    data: {
      tenantId,
      name,
      variants: variants as unknown as Prisma.InputJsonValue,
      active: true,
    },
  });
}

export async function listExperiments(tenantId: string) {
  return prisma.experiment.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
  });
}

export async function getActiveExperimentAssignment(
  tenantId: string,
  userId: string
): Promise<{ experimentId: string; variant: string; algorithmVersion: string } | null> {
  const exp = await prisma.experiment.findFirst({
    where: { tenantId, active: true },
    orderBy: { createdAt: "desc" },
  });
  if (!exp) return null;

  const variants = Array.isArray(exp.variants)
    ? (exp.variants as unknown as ExperimentVariant[])
    : [];
  const chosen = assignVariant(userId, exp.id, variants);
  if (!chosen) return null;

  return {
    experimentId: exp.id,
    variant: chosen.name,
    algorithmVersion: chosen.algorithmVersion,
  };
}

export async function getTenantAnalyticsOverview(tenantId: string) {
  const [events, entityCount, recLogs] = await Promise.all([
    prisma.event.findMany({
      where: { tenantId },
      select: {
        userId: true,
        entityId: true,
        category: true,
        eventType: true,
        createdAt: true,
      },
    }),
    prisma.entity.count({ where: { tenantId } }),
    prisma.recommendationLog.findMany({
      where: { tenantId },
      select: {
        userId: true,
        entityId: true,
        algorithmVersion: true,
        variant: true,
        servedAt: true,
      },
    }),
  ]);

  const activeUsers = new Set(events.map((e) => e.userId)).size;
  const catCounts = new Map<string, number>();
  for (const e of events) {
    catCounts.set(e.category, (catCounts.get(e.category) ?? 0) + 1);
  }
  const topCategories = [...catCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([category, count]) => ({ category, count }));

  const recommendedEntities = new Set(recLogs.map((r) => r.entityId)).size;
  const catalogCoverage = entityCount > 0 ? recommendedEntities / entityCount : 0;

  // Attribution: join RecommendationLog -> click/purchase Event for same (userId, entityId) after servedAt
  const eventsByUserEntity = new Map<string, Array<{ eventType: string; createdAt: Date }>>();
  for (const e of events) {
    if (e.eventType !== "click" && e.eventType !== "purchase") continue;
    const key = `${e.userId}\0${e.entityId}`;
    const list = eventsByUserEntity.get(key) ?? [];
    list.push({ eventType: e.eventType, createdAt: e.createdAt });
    eventsByUserEntity.set(key, list);
  }

  const byAlgorithm = new Map<
    string,
    { impressions: number; clicks: number; purchases: number }
  >();

  for (const log of recLogs) {
    const algoKey = log.variant
      ? `${log.algorithmVersion}:${log.variant}`
      : log.algorithmVersion;
    const bucket = byAlgorithm.get(algoKey) ?? {
      impressions: 0,
      clicks: 0,
      purchases: 0,
    };
    bucket.impressions += 1;

    const matchingEvents = eventsByUserEntity.get(`${log.userId}\0${log.entityId}`) ?? [];
    const hasClick = matchingEvents.some(
      (ev) => ev.eventType === "click" && ev.createdAt >= log.servedAt
    );
    const hasPurchase = matchingEvents.some(
      (ev) => ev.eventType === "purchase" && ev.createdAt >= log.servedAt
    );
    if (hasClick) bucket.clicks += 1;
    if (hasPurchase) bucket.purchases += 1;

    byAlgorithm.set(algoKey, bucket);
  }

  const attribution = [...byAlgorithm.entries()].map(([key, stats]) => ({
    key,
    impressions: stats.impressions,
    clicks: stats.clicks,
    purchases: stats.purchases,
    ctr: stats.impressions > 0 ? stats.clicks / stats.impressions : 0,
    conversionRate: stats.impressions > 0 ? stats.purchases / stats.impressions : 0,
  }));

  return {
    activeUsers,
    eventVolume: events.length,
    topCategories,
    catalogCoverage,
    attribution,
  };
}
