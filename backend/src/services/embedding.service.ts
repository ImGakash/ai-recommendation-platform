import { createHash } from "node:crypto";
import type { Entity } from "@prisma/client";
import prisma from "../lib/prisma";
import {
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_DIM,
  upsertEntityEmbedding,
} from "./vectorStore.service";

const MAX_TEXT_CHARS = 2000;

const CONCEPT_CLUSTERS: ReadonlyArray<readonly string[]> = [
  ["container", "containers", "orchestration", "docker", "kubernetes", "k8s", "pod", "helm", "devops", "deployment", "cluster", "terraform", "ci", "cd"],
  ["frontend", "ui", "ux", "react", "vue", "angular", "css", "html", "dom", "browser", "component", "tailwind", "layout", "typescript", "javascript"],
  ["backend", "server", "api", "rest", "graphql", "node", "express", "microservice", "database", "sql", "postgres", "postgresql", "prisma", "orm", "query"],
  ["audio", "sound", "music", "headphone", "headphones", "earbuds", "speaker", "microphone", "mic", "acoustic", "noise", "canceling", "anc", "podcast", "synth", "jazz"],
  ["photography", "camera", "lens", "optics", "portrait", "tripod", "shutter", "aperture", "dslr", "mirrorless", "photo", "lighting", "studio"],
  ["desk", "workspace", "ergonomic", "ergonomics", "monitor", "ultrawide", "display", "keyboard", "mechanical", "mouse", "arm", "stand", "dock", "thunderbolt", "mat"],
  ["security", "auth", "authentication", "oauth", "jwt", "tls", "ssl", "encryption", "hash", "firewall", "vulnerability", "cybersecurity", "iam"],
  ["data", "analytics", "ml", "machine", "learning", "ai", "vector", "embedding", "statistics", "pipeline", "etl", "warehouse", "python"],
  ["cloud", "aws", "gcp", "azure", "serverless", "lambda", "vpc", "iam", "s3", "storage", "cdn", "terraform"],
  ["mobile", "ios", "android", "swift", "kotlin", "flutter", "react-native", "app"],
  ["book", "course", "tutorial", "guide", "mastery", "bootcamp", "workshop", "learn", "education", "training"],
  ["fitness", "workout", "running", "yoga", "gym", "health", "cardio", "strength"],
];

function fnv1a(str: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (const v of vec) sumSq += v * v;
  const norm = Math.sqrt(sumSq);
  if (norm === 0) {
    const fallback = new Array<number>(vec.length).fill(0);
    fallback[0] = 1;
    return fallback;
  }
  return vec.map((v) => v / norm);
}

export function computeSourceHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function buildEntityEmbeddingText(entity: {
  title: string;
  category: string;
  metadata?: unknown;
}): string {
  const parts: string[] = [entity.title, entity.category];

  if (entity.metadata && typeof entity.metadata === "object" && !Array.isArray(entity.metadata)) {
    const meta = entity.metadata as Record<string, unknown>;
    const preferredKeys = ["description", "summary", "tags", "level", "brand", "topic", "author"];
    for (const key of preferredKeys) {
      const val = meta[key];
      if (typeof val === "string" || typeof val === "number") {
        parts.push(String(val));
      } else if (Array.isArray(val)) {
        parts.push(val.map(String).join(" "));
      }
    }
  }

  const combined = parts.join(" ").replace(/\s+/g, " ").trim();
  return combined.length > MAX_TEXT_CHARS ? combined.slice(0, MAX_TEXT_CHARS) : combined;
}

export async function embedText(
  text: string,
  task: "retrieval.query" | "retrieval.passage" = "retrieval.query"
): Promise<number[]> {
  if (process.env.PROVIDER_MODE !== "local" && process.env.EMBEDDING_API_URL) {
    if (!process.env.EMBEDDING_API_KEY) {
      throw new Error("EMBEDDING_API_URL is configured but EMBEDDING_API_KEY is missing");
    }
    const model = process.env.EMBEDDING_MODEL || "jina-embeddings-v5-text-small";
    console.info(`[embedding] Using external provider (${model})`);

    const res = await fetch(process.env.EMBEDDING_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.EMBEDDING_API_KEY}`,
      },
      body: JSON.stringify({
        input: [text],
        model,
        task,
        dimensions: EMBEDDING_DIM,
        normalized: true,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Embedding provider error (${res.status}): ${errText}`);
    }

    const body = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
    const raw = body.data?.[0]?.embedding;
    if (!Array.isArray(raw) || raw.length < EMBEDDING_DIM) {
      throw new Error("Embedding provider returned invalid or undersized vector");
    }

    return l2Normalize(raw.slice(0, EMBEDDING_DIM));
  }

  console.info("[embedding] Using local deterministic encoder");

  // Deterministic 384-dim local semantic encoder (zero external cost)
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  // Concept-cluster subspace (dims 0..63) for zero-keyword-overlap semantic matching
  for (const token of tokens) {
    for (let cIdx = 0; cIdx < CONCEPT_CLUSTERS.length; cIdx++) {
      const cluster = CONCEPT_CLUSTERS[cIdx]!;
      if (cluster.includes(token)) {
        vec[cIdx * 2] = (vec[cIdx * 2] ?? 0) + 2.5;
        vec[cIdx * 2 + 1] = (vec[cIdx * 2 + 1] ?? 0) + 1.5;
      }
    }
  }

  // Token + character trigram hashing into dims 64..383
  const hashOffset = 64;
  const hashSpan = EMBEDDING_DIM - hashOffset;

  for (const token of tokens) {
    const idx = hashOffset + (fnv1a(token, 13) % hashSpan);
    const sign = (fnv1a(token, 97) & 1) === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * 1.0;

    for (let i = 0; i <= token.length - 3; i++) {
      const tri = token.slice(i, i + 3);
      const tIdx = hashOffset + (fnv1a(tri, 37) % hashSpan);
      const tSign = (fnv1a(tri, 101) & 1) === 0 ? 1 : -1;
      vec[tIdx] = (vec[tIdx] ?? 0) + tSign * 0.4;
    }
  }

  return l2Normalize(vec);
}

export async function embedEntityIfChanged(
  tenantId: string,
  entity: Pick<Entity, "entityId" | "title" | "category" | "metadata">,
  model = DEFAULT_EMBEDDING_MODEL
): Promise<{ embedded: boolean; sourceHash: string }> {
  const text = buildEntityEmbeddingText(entity);
  const sourceHash = computeSourceHash(text);

  const existing = await prisma.entityEmbedding.findUnique({
    where: {
      tenantId_entityId_model: {
        tenantId,
        entityId: entity.entityId,
        model,
      },
    },
    select: { sourceHash: true },
  });

  if (existing && existing.sourceHash === sourceHash) {
    return { embedded: false, sourceHash };
  }

  const vector = await embedText(text, "retrieval.passage");
  await upsertEntityEmbedding({
    tenantId,
    entityId: entity.entityId,
    model,
    sourceHash,
    vector,
  });

  return { embedded: true, sourceHash };
}
