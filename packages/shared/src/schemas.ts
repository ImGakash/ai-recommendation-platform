import { z } from "zod";

export const EVENT_TYPES = ["view", "click", "save", "purchase", "search"] as const;

export const EventTypeSchema = z.enum(EVENT_TYPES);

const nonEmptyIdentifier = (field: string, max = 128) =>
  z
    .string({ required_error: `${field} is required` })
    .trim()
    .min(1, `${field} must not be empty`)
    .max(max, `${field} must be at most ${max} characters`);

const MAX_METADATA_BYTES = 8192;

export const MetadataSchema = z
  .record(z.string(), z.unknown())
  .refine(
    (val) => new TextEncoder().encode(JSON.stringify(val)).length <= MAX_METADATA_BYTES,
    `metadata serialized size must be at most ${MAX_METADATA_BYTES} bytes`
  );

export const EventInputSchema = z
  .object({
    userId: nonEmptyIdentifier("userId"),
    eventType: EventTypeSchema,
    entityId: nonEmptyIdentifier("entityId"),
    category: nonEmptyIdentifier("category"),
    sessionId: nonEmptyIdentifier("sessionId").optional(),
    dwellSeconds: z.number().min(0).max(86400).optional(),
    metadata: MetadataSchema.optional(),
  })
  .strict();

export const SDKTrackEventInputSchema = EventInputSchema.omit({ userId: true }).strict();

export const EntityInputSchema = z
  .object({
    entityId: nonEmptyIdentifier("entityId"),
    title: nonEmptyIdentifier("title", 256),
    category: nonEmptyIdentifier("category"),
    publishedAt: z.string().datetime().optional(),
    metadata: MetadataSchema.optional(),
  })
  .strict();

export const BlendingWeightsSchema = z
  .object({
    alpha: z.number().min(0).max(1),
    beta: z.number().min(0).max(1),
    gamma: z.number().min(0).max(1),
  })
  .strict();

export const TenantSettingsSchema = z
  .object({
    eventWeights: z
      .object({
        view: z.number().min(0).max(1000).optional(),
        click: z.number().min(0).max(1000).optional(),
        save: z.number().min(0).max(1000).optional(),
        purchase: z.number().min(0).max(1000).optional(),
        search: z.number().min(0).max(1000).optional(),
      })
      .strict()
      .optional(),
    halfLifeDays: z.number().positive().max(3650).optional(),
    sessionHalfLifeMinutes: z.number().positive().max(1440).optional(),
    rankingWeights: z
      .object({
        affinity: z.number().min(0).max(1),
        popularity: z.number().min(0).max(1),
        freshness: z.number().min(0).max(1),
        metadataMatch: z.number().min(0).max(1),
      })
      .strict()
      .optional(),
    blendingWeights: BlendingWeightsSchema.optional(),
    surfaceWeights: z.record(z.string().min(1), BlendingWeightsSchema).optional(),
  })
  .strict();

export const PostRecommendationsInputSchema = z
  .object({
    userId: nonEmptyIdentifier("userId"),
    sessionId: nonEmptyIdentifier("sessionId").optional(),
    surface: z.string().trim().min(1).max(64).optional(),
    currentEntityId: nonEmptyIdentifier("currentEntityId").optional(),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .strict();

export const SearchInputSchema = z
  .object({
    query: nonEmptyIdentifier("query", 512),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .strict();

export const ImageInputSchema = z
  .object({
    userId: nonEmptyIdentifier("userId").optional(),
    sessionId: nonEmptyIdentifier("sessionId").optional(),
    entityId: nonEmptyIdentifier("entityId").optional(),
    category: nonEmptyIdentifier("category").optional(),
    action: z.enum(["index", "search", "track"]).default("search"),
    dataBase64: z.string().min(1, "dataBase64 is required").max(8_000_000),
    filename: z.string().trim().max(256).optional(),
    consentAccepted: z.literal(true, {
      errorMap: () => ({ message: "consentAccepted must be true" }),
    }),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .strict();

export const VoiceInputSchema = z
  .object({
    userId: nonEmptyIdentifier("userId").optional(),
    sessionId: nonEmptyIdentifier("sessionId").optional(),
    action: z.enum(["search", "track"]).default("search"),
    dataBase64: z.string().min(1, "dataBase64 is required").max(14_000_000),
    durationSeconds: z.number().min(0.1).max(120).optional(),
    filename: z.string().trim().max(256).optional(),
    consentAccepted: z.literal(true, {
      errorMap: () => ({ message: "consentAccepted must be true" }),
    }),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .strict();

export const BulkEntitiesInputSchema = z
  .object({
    entities: z
      .array(EntityInputSchema)
      .min(1, "entities must contain at least 1 item")
      .max(500, "entities must contain at most 500 items per request"),
  })
  .strict();

export const BatchEventsInputSchema = z
  .object({
    events: z
      .array(EventInputSchema)
      .min(1, "events must contain at least 1 item")
      .max(200, "events must contain at most 200 items per batch"),
  })
  .strict();

export const UserTokenRequestSchema = z
  .object({
    userId: nonEmptyIdentifier("userId"),
    ttlSeconds: z.number().int().min(60).max(86400).default(900),
  })
  .strict();

export const AliasInputSchema = z
  .object({
    previousId: nonEmptyIdentifier("previousId"),
    userId: nonEmptyIdentifier("userId"),
  })
  .strict();

export const ExperimentInputSchema = z
  .object({
    name: nonEmptyIdentifier("name", 128),
    variants: z
      .array(
        z.object({
          name: nonEmptyIdentifier("variantName", 64),
          weight: z.number().int().min(1).max(100),
          algorithmVersion: nonEmptyIdentifier("algorithmVersion", 64),
        })
      )
      .min(2)
      .max(5),
  })
  .strict();

export const PaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().trim().min(1).optional(),
});

export const RecommendationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
  surface: z.string().trim().min(1).max(64).optional(),
});
