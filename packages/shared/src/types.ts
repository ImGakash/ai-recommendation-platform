import type { z } from "zod";
import type {
  BulkEntitiesInputSchema,
  EntityInputSchema,
  EventInputSchema,
  EventTypeSchema,
  ImageInputSchema,
  PostRecommendationsInputSchema,
  SDKTrackEventInputSchema,
  SearchInputSchema,
  TenantSettingsSchema,
  VoiceInputSchema,
} from "./schemas";

export type EventType = z.infer<typeof EventTypeSchema>;
export type EventInput = z.infer<typeof EventInputSchema>;
export type SDKTrackEventInput = z.infer<typeof SDKTrackEventInputSchema>;
export type EntityInput = z.infer<typeof EntityInputSchema>;
export type BulkEntitiesInput = z.infer<typeof BulkEntitiesInputSchema>;
export type TenantSettingsInput = z.infer<typeof TenantSettingsSchema>;
export type PostRecommendationsInput = z.infer<typeof PostRecommendationsInputSchema>;
export type SearchInput = z.infer<typeof SearchInputSchema>;
export type ImageInput = z.infer<typeof ImageInputSchema>;
export type VoiceInput = z.infer<typeof VoiceInputSchema>;

export interface AsyncJobAccepted {
  jobId: string;
  assetId: string;
  status: string;
}

export interface JobStatusRecord {
  id: string;
  tenantId: string;
  type: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  result: Record<string, unknown> | null;
  deadLetteredAt: string | Date | null;
  createdAt: string | Date;
  updatedAt: string | Date;
}

export interface SearchHit {
  id: string;
  entityId: string;
  title: string;
  category: string;
  similarity: number;
  metadata: Record<string, unknown> | null;
}

export interface SearchResult {
  items: SearchHit[];
}

export interface RecommendationContextOptions {
  limit?: number;
  surface?: string;
  currentEntityId?: string;
  sessionId?: string;
}

export interface SDKConfig {
  apiKey: string;
  endpoint: string;
  userToken?: string;
  timeoutMs?: number;
  maxRetries?: number;
  batchSize?: number;
  flushIntervalMs?: number;
  consentGranted?: boolean;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  requestId: string;
}

export type ApiResponse<T> =
  | { success: true; data: T }
  | { success: false; error: ApiErrorBody };

export interface EventRecord {
  id: string;
  tenantId: string;
  userId: string;
  eventType: string;
  entityId: string;
  category: string;
  metadata: Record<string, unknown> | null;
  createdAt: string | Date;
}

export interface EntityRecord {
  id: string;
  tenantId: string;
  entityId: string;
  title: string;
  category: string;
  metadata: Record<string, unknown> | null;
  createdAt: string | Date;
  updatedAt: string | Date;
}

export interface PaginatedEntitiesResult {
  items: EntityRecord[];
  nextCursor: string | null;
}

export interface ProfileRecord {
  id: string;
  tenantId: string;
  userId: string;
  category: string;
  score: number;
  eventCount: number;
  lastEventAt: string | Date;
  decayedAt: string | Date;
  updatedAt: string | Date;
}

export interface RecommendationReason {
  signal: string;
  contribution: number;
}

export interface RecommendedItem {
  id: string;
  entityId: string;
  title: string;
  category: string;
  score: number;
  reasons: RecommendationReason[];
  metadata: Record<string, unknown> | null;
}

export type RecommendationSource = "catalog" | "affinity_fallback" | "cold_start";

export interface RecommendationResult {
  source: RecommendationSource;
  items: RecommendedItem[];
}
