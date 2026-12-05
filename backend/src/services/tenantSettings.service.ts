import type { Prisma } from "@prisma/client";
import type { EventType, TenantSettingsInput } from "@ai-platform/shared";
import prisma from "../lib/prisma";
import { EVENT_WEIGHTS } from "../utils/eventWeights";

export interface RankingWeights {
  affinity: number;
  popularity: number;
  freshness: number;
  metadataMatch: number;
}

export interface BlendingWeights {
  alpha: number; // long-term affinity
  beta: number;  // session intent
  gamma: number; // co-occurrence lift
}

export interface ResolvedTenantSettings {
  eventWeights: Record<EventType, number>;
  halfLifeDays: number;
  sessionHalfLifeMinutes: number;
  rankingWeights: RankingWeights;
  blendingWeights: BlendingWeights;
  surfaceWeights: Record<string, BlendingWeights>;
}

export const DEFAULT_HALF_LIFE_DAYS = 14;
export const DEFAULT_SESSION_HALF_LIFE_MINUTES = 30;

export const DEFAULT_RANKING_WEIGHTS: RankingWeights = {
  affinity: 0.5,
  popularity: 0.2,
  freshness: 0.2,
  metadataMatch: 0.1,
};

export const DEFAULT_BLENDING_WEIGHTS: BlendingWeights = {
  alpha: 0.25,
  beta: 0.45,
  gamma: 0.30,
};

function normalizeRankingWeights(raw: Partial<RankingWeights> | undefined): RankingWeights {
  const merged: RankingWeights = {
    affinity: raw?.affinity ?? DEFAULT_RANKING_WEIGHTS.affinity,
    popularity: raw?.popularity ?? DEFAULT_RANKING_WEIGHTS.popularity,
    freshness: raw?.freshness ?? DEFAULT_RANKING_WEIGHTS.freshness,
    metadataMatch: raw?.metadataMatch ?? DEFAULT_RANKING_WEIGHTS.metadataMatch,
  };
  const sum = merged.affinity + merged.popularity + merged.freshness + merged.metadataMatch;
  if (sum <= 0) {
    return { ...DEFAULT_RANKING_WEIGHTS };
  }
  return {
    affinity: merged.affinity / sum,
    popularity: merged.popularity / sum,
    freshness: merged.freshness / sum,
    metadataMatch: merged.metadataMatch / sum,
  };
}

function normalizeBlendingWeights(raw: Partial<BlendingWeights> | undefined): BlendingWeights {
  const merged: BlendingWeights = {
    alpha: raw?.alpha ?? DEFAULT_BLENDING_WEIGHTS.alpha,
    beta: raw?.beta ?? DEFAULT_BLENDING_WEIGHTS.beta,
    gamma: raw?.gamma ?? DEFAULT_BLENDING_WEIGHTS.gamma,
  };
  const sum = merged.alpha + merged.beta + merged.gamma;
  if (sum <= 0) {
    return { ...DEFAULT_BLENDING_WEIGHTS };
  }
  return {
    alpha: merged.alpha / sum,
    beta: merged.beta / sum,
    gamma: merged.gamma / sum,
  };
}

export function resolveBlendingForSurface(
  settings: ResolvedTenantSettings,
  surface?: string
): BlendingWeights {
  if (surface && settings.surfaceWeights[surface]) {
    return settings.surfaceWeights[surface]!;
  }
  return settings.blendingWeights;
}

export function parseTenantSettings(raw: unknown): ResolvedTenantSettings {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Partial<TenantSettingsInput>;

  const eventWeights: Record<EventType, number> = {
    view: obj.eventWeights?.view ?? EVENT_WEIGHTS.view,
    click: obj.eventWeights?.click ?? EVENT_WEIGHTS.click,
    save: obj.eventWeights?.save ?? EVENT_WEIGHTS.save,
    purchase: obj.eventWeights?.purchase ?? EVENT_WEIGHTS.purchase,
    search: obj.eventWeights?.search ?? EVENT_WEIGHTS.search,
  };

  const halfLifeDays =
    typeof obj.halfLifeDays === "number" && obj.halfLifeDays > 0
      ? obj.halfLifeDays
      : DEFAULT_HALF_LIFE_DAYS;

  const sessionHalfLifeMinutes =
    typeof obj.sessionHalfLifeMinutes === "number" && obj.sessionHalfLifeMinutes > 0
      ? obj.sessionHalfLifeMinutes
      : DEFAULT_SESSION_HALF_LIFE_MINUTES;

  const rankingWeights = normalizeRankingWeights(obj.rankingWeights);
  const blendingWeights = normalizeBlendingWeights(obj.blendingWeights);

  const surfaceWeights: Record<string, BlendingWeights> = {};
  if (obj.surfaceWeights && typeof obj.surfaceWeights === "object") {
    for (const [surface, w] of Object.entries(obj.surfaceWeights)) {
      surfaceWeights[surface] = normalizeBlendingWeights(w);
    }
  }

  return {
    eventWeights,
    halfLifeDays,
    sessionHalfLifeMinutes,
    rankingWeights,
    blendingWeights,
    surfaceWeights,
  };
}

export async function getTenantSettings(tenantId: string): Promise<ResolvedTenantSettings> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { settings: true },
  });
  return parseTenantSettings(tenant?.settings);
}

export async function updateTenantSettings(
  tenantId: string,
  patch: TenantSettingsInput
): Promise<ResolvedTenantSettings> {
  const current = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { settings: true },
  });

  const currentObj = (
    current?.settings && typeof current.settings === "object" ? current.settings : {}
  ) as TenantSettingsInput;

  const merged: TenantSettingsInput = {
    ...(currentObj.halfLifeDays !== undefined ? { halfLifeDays: currentObj.halfLifeDays } : {}),
    ...(patch.halfLifeDays !== undefined ? { halfLifeDays: patch.halfLifeDays } : {}),
    ...(currentObj.sessionHalfLifeMinutes !== undefined
      ? { sessionHalfLifeMinutes: currentObj.sessionHalfLifeMinutes }
      : {}),
    ...(patch.sessionHalfLifeMinutes !== undefined
      ? { sessionHalfLifeMinutes: patch.sessionHalfLifeMinutes }
      : {}),
    ...(currentObj.eventWeights || patch.eventWeights
      ? {
          eventWeights: {
            ...currentObj.eventWeights,
            ...patch.eventWeights,
          },
        }
      : {}),
    ...(currentObj.rankingWeights || patch.rankingWeights
      ? {
          rankingWeights: {
            ...currentObj.rankingWeights,
            ...patch.rankingWeights,
          } as RankingWeights,
        }
      : {}),
    ...(currentObj.blendingWeights || patch.blendingWeights
      ? {
          blendingWeights: {
            ...currentObj.blendingWeights,
            ...patch.blendingWeights,
          } as BlendingWeights,
        }
      : {}),
    ...(currentObj.surfaceWeights || patch.surfaceWeights
      ? {
          surfaceWeights: {
            ...currentObj.surfaceWeights,
            ...patch.surfaceWeights,
          },
        }
      : {}),
  };

  await prisma.tenant.update({
    where: { id: tenantId },
    data: { settings: merged as Prisma.InputJsonValue },
  });

  return parseTenantSettings(merged);
}
