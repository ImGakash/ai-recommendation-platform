import type { Entity, Prisma, Profile, SessionProfile } from "@prisma/client";
import type {
  RecommendationReason,
  RecommendationResult,
  RecommendedItem,
} from "@ai-platform/shared";
import prisma from "../lib/prisma";
import {
  getTenantSettings,
  resolveBlendingForSurface,
  type BlendingWeights,
  type RankingWeights,
} from "./tenantSettings.service";
import { computeDecayFactor, minMaxNormalize } from "../utils/scoring";
import { getUserCentroid } from "./semanticProfile.service";
import { searchSimilarByVector } from "./vectorStore.service";
import { getActiveExperimentAssignment } from "./analytics.service";

export interface ScoringContext {
  profiles: Profile[];
  sessionProfiles?: SessionProfile[];
  halfLifeDays: number;
  sessionHalfLifeMinutes?: number;
  rankingWeights: RankingWeights;
  blendingWeights?: BlendingWeights;
  seenEntityIds: Set<string>;
  preferredMetadata: Map<string, Set<string>>;
  cooccurrenceLiftByEntityId?: Map<string, number>;
  transitionProbByCategory?: Map<string, number>;
  semanticSimByEntityId?: Map<string, number>;
  now: Date;
}

const SEEN_PENALTY = 0.15;
const FRESHNESS_HALF_LIFE_DAYS = 30;
const CANDIDATE_LIMIT = 300;
const SESSION_ANCHOR_LIMIT = 5;

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function extractMetadataPairs(meta: unknown): Array<[string, string]> {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return [];
  const pairs: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(meta as Record<string, unknown>)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      pairs.push([k, String(v).toLowerCase()]);
    }
  }
  return pairs;
}

function computeMetadataOverlap(
  entityMeta: unknown,
  preferredMetadata: Map<string, Set<string>>
): number {
  if (preferredMetadata.size === 0) return 0;
  const pairs = extractMetadataPairs(entityMeta);
  if (pairs.length === 0) return 0;

  let matches = 0;
  for (const [k, val] of pairs) {
    if (preferredMetadata.get(k)?.has(val)) {
      matches += 1;
    }
  }
  return matches / pairs.length;
}

/**
 * Step 1a (Retrieval - V2): cheap, SQL, tenant-scoped candidate generation.
 */
export async function generateCandidates(
  tenantId: string,
  purchasedIds: string[]
): Promise<Entity[]> {
  return prisma.entity.findMany({
    where: {
      tenantId,
      ...(purchasedIds.length > 0 ? { entityId: { notIn: purchasedIds } } : {}),
    },
    orderBy: [{ popularityScore: "desc" }, { publishedAt: "desc" }],
    take: CANDIDATE_LIMIT,
  });
}

/**
 * Step 1b (Retrieval - V3): intent candidate generator from current session's last N entities
 * and currentEntityId, using mined EntityCooccurrence and CategoryTransition.
 */
export async function generateIntentCandidates(
  tenantId: string,
  sessionId: string | undefined,
  currentEntityId: string | undefined,
  purchasedIds: string[]
): Promise<{
  intentEntities: Entity[];
  cooccurrenceLiftByEntityId: Map<string, number>;
  transitionProbByCategory: Map<string, number>;
}> {
  const cooccurrenceLiftByEntityId = new Map<string, number>();
  const transitionProbByCategory = new Map<string, number>();

  if (!sessionId && !currentEntityId) {
    return {
      intentEntities: [],
      cooccurrenceLiftByEntityId,
      transitionProbByCategory,
    };
  }

  const sessionEvents = sessionId
    ? await prisma.event.findMany({
      where: { tenantId, sessionId },
      orderBy: { createdAt: "desc" },
      take: 25,
      select: { entityId: true, category: true },
    })
    : [];

  const anchorEntitySet = new Set<string>();
  const anchorCategorySet = new Set<string>();

  if (currentEntityId) {
    anchorEntitySet.add(currentEntityId);
    const currentEnt = await prisma.entity.findUnique({
      where: { tenantId_entityId: { tenantId, entityId: currentEntityId } },
      select: { category: true },
    });
    if (currentEnt) anchorCategorySet.add(currentEnt.category);
  }

  for (const ev of sessionEvents) {
    if (anchorEntitySet.size < SESSION_ANCHOR_LIMIT) {
      anchorEntitySet.add(ev.entityId);
    }
    if (anchorCategorySet.size < SESSION_ANCHOR_LIMIT) {
      anchorCategorySet.add(ev.category);
    }
  }

  const anchorEntities = [...anchorEntitySet];
  const anchorCategories = [...anchorCategorySet];

  const [cooccurrences, transitions] = await Promise.all([
    anchorEntities.length > 0
      ? prisma.entityCooccurrence.findMany({
        where: { tenantId, entityIdA: { in: anchorEntities } },
        orderBy: { lift: "desc" },
        take: 100,
      })
      : Promise.resolve([]),
    anchorCategories.length > 0
      ? prisma.categoryTransition.findMany({
        where: { tenantId, fromCategory: { in: anchorCategories } },
        orderBy: { prob: "desc" },
        take: 50,
      })
      : Promise.resolve([]),
  ]);

  const purchasedSet = new Set(purchasedIds);
  for (const c of cooccurrences) {
    if (purchasedSet.has(c.entityIdB) || anchorEntitySet.has(c.entityIdB)) continue;
    const prev = cooccurrenceLiftByEntityId.get(c.entityIdB) ?? 0;
    if (c.lift > prev) cooccurrenceLiftByEntityId.set(c.entityIdB, c.lift);
  }

  for (const t of transitions) {
    const prev = transitionProbByCategory.get(t.toCategory) ?? 0;
    if (t.prob > prev) transitionProbByCategory.set(t.toCategory, t.prob);
  }

  const targetEntityIds = [...cooccurrenceLiftByEntityId.keys()];
  const targetCategories = [...transitionProbByCategory.keys()];

  if (targetEntityIds.length === 0 && targetCategories.length === 0) {
    return {
      intentEntities: [],
      cooccurrenceLiftByEntityId,
      transitionProbByCategory,
    };
  }

  const intentEntities = await prisma.entity.findMany({
    where: {
      tenantId,
      ...(purchasedIds.length > 0 ? { entityId: { notIn: purchasedIds } } : {}),
      OR: [
        ...(targetEntityIds.length > 0 ? [{ entityId: { in: targetEntityIds } }] : []),
        ...(targetCategories.length > 0 ? [{ category: { in: targetCategories } }] : []),
      ],
    },
    take: 150,
  });

  return {
    intentEntities,
    cooccurrenceLiftByEntityId,
    transitionProbByCategory,
  };
}

/**
 * Step 1c (Retrieval - V4): vector candidate generator using user's semantic centroid.
 */
export async function generateVectorCandidates(
  tenantId: string,
  userId: string,
  purchasedIds: string[],
  limit = 100
): Promise<{
  vectorEntities: Entity[];
  semanticSimByEntityId: Map<string, number>;
}> {
  const semanticSimByEntityId = new Map<string, number>();
  const centroid = await getUserCentroid(tenantId, userId);
  if (!centroid) {
    return { vectorEntities: [], semanticSimByEntityId };
  }

  const hits = await searchSimilarByVector({
    tenantId,
    queryVector: centroid,
    limit: limit + purchasedIds.length,
  });

  const purchasedSet = new Set(purchasedIds);
  const targetIds: string[] = [];
  for (const h of hits) {
    if (purchasedSet.has(h.entityId)) continue;
    const sim = Math.max(0, Number(h.similarity));
    semanticSimByEntityId.set(h.entityId, sim);
    targetIds.push(h.entityId);
    if (targetIds.length >= limit) break;
  }

  if (targetIds.length === 0) {
    return { vectorEntities: [], semanticSimByEntityId };
  }

  const vectorEntities = await prisma.entity.findMany({
    where: { tenantId, entityId: { in: targetIds } },
  });

  return { vectorEntities, semanticSimByEntityId };
}

/**
 * Step 2 (Scoring): in-process normalization, V2 + V3 signal blending, and explanations.
 */
export function scoreCandidates(
  candidates: Entity[],
  ctx: ScoringContext
): RecommendedItem[] {
  if (candidates.length === 0) return [];

  const decayedAffinityByCategory = new Map<string, number>();
  for (const p of ctx.profiles) {
    const ageDays =
      (ctx.now.getTime() - p.decayedAt.getTime()) / (1000 * 60 * 60 * 24);
    const decayedScore = p.score * computeDecayFactor(ageDays, ctx.halfLifeDays);
    decayedAffinityByCategory.set(p.category, decayedScore);
  }

  const sessionHalfLifeMin = ctx.sessionHalfLifeMinutes ?? 30;
  const decayedSessionByCategory = new Map<string, number>();
  for (const sp of ctx.sessionProfiles ?? []) {
    const ageMinutes = (ctx.now.getTime() - sp.decayedAt.getTime()) / (1000 * 60);
    const decayedScore = sp.score * computeDecayFactor(ageMinutes, sessionHalfLifeMin);
    decayedSessionByCategory.set(sp.category, decayedScore);
  }

  const transitionProbs = ctx.transitionProbByCategory ?? new Map<string, number>();
  const cooccurrenceLifts = ctx.cooccurrenceLiftByEntityId ?? new Map<string, number>();
  const semanticSims = ctx.semanticSimByEntityId ?? new Map<string, number>();

  const hasSessionContext =
    decayedSessionByCategory.size > 0 ||
    transitionProbs.size > 0 ||
    cooccurrenceLifts.size > 0;
  const hasSemantic = semanticSims.size > 0;

  const rawAffinities = candidates.map(
    (e) => decayedAffinityByCategory.get(e.category) ?? 0
  );
  const rawSessionIntents = candidates.map((e) => {
    const sessScore = decayedSessionByCategory.get(e.category) ?? 0;
    const transBoost = (transitionProbs.get(e.category) ?? 0) * 10;
    return sessScore + transBoost;
  });
  const rawCooccurrenceLifts = candidates.map(
    (e) => cooccurrenceLifts.get(e.entityId) ?? 0
  );
  const rawSemantics = candidates.map((e) => semanticSims.get(e.entityId) ?? 0);
  const rawPopularities = candidates.map((e) =>
    e.popularityScore > 0 ? e.popularityScore : e.viewCount + e.conversionCount * 5
  );
  const rawFreshnesses = candidates.map((e) => {
    const ageDays =
      (ctx.now.getTime() - e.publishedAt.getTime()) / (1000 * 60 * 60 * 24);
    return computeDecayFactor(ageDays, FRESHNESS_HALF_LIFE_DAYS);
  });
  const rawMetadataMatches = candidates.map((e) =>
    computeMetadataOverlap(e.metadata, ctx.preferredMetadata)
  );

  const normAff = minMaxNormalize(rawAffinities);
  const normSess = minMaxNormalize(rawSessionIntents);
  const normCo = minMaxNormalize(rawCooccurrenceLifts);
  const normSem = minMaxNormalize(rawSemantics);
  const normPop = minMaxNormalize(rawPopularities);
  const normFresh = minMaxNormalize(rawFreshnesses);
  const normMeta = minMaxNormalize(rawMetadataMatches);

  const w = ctx.rankingWeights;
  const blend = ctx.blendingWeights ?? { alpha: 0.25, beta: 0.45, gamma: 0.30 };

  const scored = candidates.map((entity, idx) => {
    const cPop = w.popularity * (normPop[idx] ?? 0);
    const cFresh = w.freshness * (normFresh[idx] ?? 0);
    const cMeta = w.metadataMatch * (normMeta[idx] ?? 0);
    const cSem = hasSemantic ? 0.35 * (normSem[idx] ?? 0) : 0;
    const penalty = ctx.seenEntityIds.has(entity.entityId) ? SEEN_PENALTY : 0;

    let cAff = 0;
    let cSess = 0;
    let cCo = 0;

    if (hasSessionContext) {
      cAff = w.affinity * blend.alpha * (normAff[idx] ?? 0);
      cSess = w.affinity * blend.beta * (normSess[idx] ?? 0);
      cCo = w.affinity * blend.gamma * (normCo[idx] ?? 0);
    } else {
      cAff = w.affinity * (normAff[idx] ?? 0);
    }

    const finalScore = round4(cAff + cSess + cCo + cSem + cPop + cFresh + cMeta - penalty);

    const reasons: RecommendationReason[] = [
      { signal: "affinity", contribution: round4(cAff) },
      { signal: "popularity", contribution: round4(cPop) },
      { signal: "freshness", contribution: round4(cFresh) },
      { signal: "metadataMatch", contribution: round4(cMeta) },
    ];
    if (cSem > 0) {
      reasons.push({ signal: "semantic", contribution: round4(cSem) });
    }
    if (cSess > 0) {
      reasons.push({ signal: "session_intent", contribution: round4(cSess) });
    }
    if (cCo > 0) {
      reasons.push({ signal: "cooccurrence_lift", contribution: round4(cCo) });
    }
    if (penalty > 0) {
      reasons.push({ signal: "seen_penalty", contribution: round4(-penalty) });
    }
    reasons.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

    return {
      id: entity.id,
      entityId: entity.entityId,
      title: entity.title,
      category: entity.category,
      score: finalScore,
      reasons,
      metadata: (entity.metadata as Record<string, unknown> | null) ?? null,
    };
  });

  scored.sort((a, b) => b.score - a.score || a.entityId.localeCompare(b.entityId));
  return scored;
}

/**
 * Step 3 (Diversity): greedy re-selection capping any single category at ceil(limit / 3).
 */
export function applyDiversity(
  scoredItems: RecommendedItem[],
  limit: number
): RecommendedItem[] {
  if (limit <= 0 || scoredItems.length === 0) return [];
  const capPerCategory = Math.max(1, Math.ceil(limit / 3));
  const counts = new Map<string, number>();
  const selected: RecommendedItem[] = [];

  for (const item of scoredItems) {
    if (selected.length >= limit) break;
    const count = counts.get(item.category) ?? 0;
    if (count < capPerCategory) {
      selected.push(item);
      counts.set(item.category, count + 1);
    }
  }

  return selected;
}

async function logRecommendations(
  tenantId: string,
  userId: string,
  items: RecommendedItem[],
  now: Date,
  surface?: string,
  experiment?: { experimentId: string; variant: string; algorithmVersion: string } | null
) {
  if (items.length === 0) return;

  await prisma.$transaction(
    async (tx) => {
      await tx.recommendationLog.createMany({
        data: items.map((item, idx) => ({
          tenantId,
          userId,
          entityId: item.entityId,
          score: item.score,
          rank: idx + 1,
          algorithmVersion: experiment?.algorithmVersion ?? "v6",
          ...(experiment
            ? { experimentId: experiment.experimentId, variant: experiment.variant }
            : {}),
          signals: (surface
            ? { surface, reasons: item.reasons }
            : item.reasons) as unknown as Prisma.InputJsonValue,
          servedAt: now,
        })),
      });
    },
    { maxWait: 30_000, timeout: 60_000 }
  );
}

export interface GetRecommendationsOptions {
  limit?: number | undefined;
  surface?: string | undefined;
  sessionId?: string | undefined;
  currentEntityId?: string | undefined;
}

export async function getRecommendations(
  tenantId: string,
  userId: string,
  limitOrOptions: number | GetRecommendationsOptions = 10,
  surfaceArg?: string
): Promise<RecommendationResult> {
  const opts: GetRecommendationsOptions =
    typeof limitOrOptions === "number"
      ? { limit: limitOrOptions, surface: surfaceArg }
      : limitOrOptions;
  const limit = opts.limit ?? 10;
  const surface = opts.surface;
  const sessionId = opts.sessionId;
  const currentEntityId = opts.currentEntityId;

  const now = new Date();
  const [profiles, sessionProfiles, settings, userEvents] = await Promise.all([
    prisma.profile.findMany({
      where: { tenantId, userId },
      orderBy: { score: "desc" },
    }),
    sessionId
      ? prisma.sessionProfile.findMany({
        where: { tenantId, sessionId },
        orderBy: { score: "desc" },
      })
      : Promise.resolve([]),
    getTenantSettings(tenantId),
    prisma.event.findMany({
      where: { tenantId, userId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { entityId: true, eventType: true, metadata: true },
    }),
  ]);

  const blendingWeights = resolveBlendingForSurface(settings, surface);

  const purchasedIds = new Set<string>();
  const seenEntityIds = new Set<string>();
  const preferredMetadata = new Map<string, Set<string>>();

  for (const ev of userEvents) {
    if (ev.eventType === "purchase") {
      purchasedIds.add(ev.entityId);
    } else {
      seenEntityIds.add(ev.entityId);
    }
    for (const [k, val] of extractMetadataPairs(ev.metadata)) {
      const set = preferredMetadata.get(k) ?? new Set<string>();
      set.add(val);
      preferredMetadata.set(k, set);
    }
  }

  const [baseCandidates, intentResult, vectorResult, experiment] = await Promise.all([
    generateCandidates(tenantId, [...purchasedIds]),
    generateIntentCandidates(tenantId, sessionId, currentEntityId, [...purchasedIds]),
    generateVectorCandidates(tenantId, userId, [...purchasedIds]),
    getActiveExperimentAssignment(tenantId, userId),
  ]);

  const candidateMap = new Map<string, Entity>();
  for (const e of baseCandidates) candidateMap.set(e.entityId, e);
  for (const e of intentResult.intentEntities) candidateMap.set(e.entityId, e);
  for (const e of vectorResult.vectorEntities) candidateMap.set(e.entityId, e);
  const candidates = [...candidateMap.values()];

  if (profiles.length === 0 && sessionProfiles.length === 0 && !currentEntityId) {
    const scoredColdStart = scoreCandidates(candidates, {
      profiles: [],
      halfLifeDays: settings.halfLifeDays,
      rankingWeights: settings.rankingWeights,
      seenEntityIds: new Set(),
      preferredMetadata: new Map(),
      now,
    });
    const coldItems = applyDiversity(scoredColdStart, limit);
    await logRecommendations(tenantId, userId, coldItems, now, surface, experiment);
    return { source: "cold_start", items: coldItems };
  }

  if (candidates.length === 0) {
    return { source: "affinity_fallback", items: [] };
  }

  const scored = scoreCandidates(candidates, {
    profiles,
    sessionProfiles,
    halfLifeDays: settings.halfLifeDays,
    sessionHalfLifeMinutes: settings.sessionHalfLifeMinutes,
    rankingWeights: settings.rankingWeights,
    blendingWeights,
    seenEntityIds,
    preferredMetadata,
    cooccurrenceLiftByEntityId: intentResult.cooccurrenceLiftByEntityId,
    transitionProbByCategory: intentResult.transitionProbByCategory,
    semanticSimByEntityId: vectorResult.semanticSimByEntityId,
    now,
  });

  const items = applyDiversity(scored, limit);
  await logRecommendations(tenantId, userId, items, now, surface, experiment);

  return {
    source: items.length > 0 ? "catalog" : "affinity_fallback",
    items,
  };
}
