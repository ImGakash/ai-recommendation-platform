import fs from "node:fs";
import path from "node:path";
import type { Entity, Profile } from "@prisma/client";
import { EVENT_WEIGHTS } from "../src/utils/eventWeights";
import { computeDecayFactor, computeDwellMultiplier } from "../src/utils/scoring";
import { DEFAULT_RANKING_WEIGHTS } from "../src/services/tenantSettings.service";
import {
  buildEntityEmbeddingText,
  embedText,
} from "../src/services/embedding.service";
import { applyDiversity, scoreCandidates } from "../src/services/recommendation.service";

interface EvalCase {
  userId: string;
  trainEntityIds: string[];
  holdoutEntityIds: string[];
}

const NOW = new Date("2026-12-05T12:00:00Z");
const K = 5;

function cosineSim(a: number[], b: number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return dot;
}

function l2Normalize(vec: number[]): number[] {
  let s = 0;
  for (const v of vec) s += v * v;
  const n = Math.sqrt(s) || 1;
  return vec.map((v) => v / n);
}

function buildCatalog(): Entity[] {
  // Deliberately includes label-mismatch categories:
  // User interacts with "cloud-infra" (Docker/Kubernetes), while target items sit in "platform-ops" or "deployments".
  const items: Array<[string, string, string, string]> = [
    ["docker-101", "Docker Containers Basics", "cloud-infra", "container virtualization images"],
    ["k8s-201", "Kubernetes Cluster Orchestration", "platform-ops", "container pod helm deployment"],
    ["helm-301", "Helm Charts for Microservices", "deployments", "kubernetes container release"],
    ["react-101", "React UI Components", "web-ui", "frontend browser dom css"],
    ["css-201", "Tailwind CSS Design Systems", "styling", "frontend ui layout components"],
    ["pg-101", "PostgreSQL Query Tuning", "databases", "sql backend server storage"],
    ["prisma-201", "Prisma ORM TypeScript", "orm-layer", "database sql backend api"],
    ["lens-101", "50mm Prime Portrait Lens", "optics", "camera photography aperture"],
    ["tripod-201", "Carbon Fiber Studio Tripod", "accessories", "camera photography studio"],
    ["anc-101", "Noise Canceling Studio Headphones", "audio-gear", "sound music acoustic anc"],
  ];

  return items.map(([entityId, title, category, description], idx) => ({
    id: `v4-eval-${idx}`,
    tenantId: "eval-v4",
    entityId,
    title,
    category,
    viewCount: 20,
    conversionCount: 2,
    popularityScore: 20,
    publishedAt: new Date(NOW.getTime() - 10 * 86_400_000),
    metadata: { description },
    createdAt: NOW,
    updatedAt: NOW,
  }));
}

async function main() {
  const catalog = buildCatalog();
  const vectors = new Map<string, number[]>();
  let totalTokens = 0;

  for (const e of catalog) {
    const text = buildEntityEmbeddingText(e);
    totalTokens += Math.ceil(text.length / 4);
    vectors.set(e.entityId, await embedText(text));
  }

  // Cost measurement: local encoder = $0/1k entities; OpenAI text-embedding-3-small ($0.02/1M tokens) reference
  const avgTokensPerEntity = totalTokens / catalog.length;
  const localCostPer1k = 0;
  const externalRefCostPer1k = ((avgTokensPerEntity * 1000) / 1_000_000) * 0.02;

  const cases: EvalCase[] = [
    { userId: "u1", trainEntityIds: ["docker-101"], holdoutEntityIds: ["k8s-201", "helm-301"] },
    { userId: "u2", trainEntityIds: ["react-101"], holdoutEntityIds: ["css-201"] },
    { userId: "u3", trainEntityIds: ["pg-101"], holdoutEntityIds: ["prisma-201"] },
    { userId: "u4", trainEntityIds: ["lens-101"], holdoutEntityIds: ["tripod-201"] },
  ];

  const byId = new Map(catalog.map((e) => [e.entityId, e]));

  let catRecall = 0;
  let vecRecall = 0;
  let hybRecall = 0;

  for (const c of cases) {
    const trainEntities = c.trainEntityIds.map((id) => byId.get(id)!);
    const candidates = catalog.filter((e) => !c.trainEntityIds.includes(e.entityId));

    // Category-only profiles
    const profiles: Profile[] = trainEntities.map((e, idx) => ({
      id: `p-${c.userId}-${idx}`,
      tenantId: "eval-v4",
      userId: c.userId,
      category: e.category,
      score: EVENT_WEIGHTS.purchase * computeDwellMultiplier(60) * computeDecayFactor(1, 14),
      eventCount: 1,
      lastEventAt: NOW,
      decayedAt: NOW,
      updatedAt: NOW,
    }));

    // Semantic user centroid
    const centroidSum = new Array<number>(384).fill(0);
    for (const te of trainEntities) {
      const v = vectors.get(te.entityId)!;
      for (let i = 0; i < 384; i++) centroidSum[i] = (centroidSum[i] ?? 0) + (v[i] ?? 0);
    }
    const centroid = l2Normalize(centroidSum);

    const semMap = new Map<string, number>();
    for (const cand of candidates) {
      semMap.set(cand.entityId, Math.max(0, cosineSim(centroid, vectors.get(cand.entityId)!)));
    }

    // 1. Category-only (V1.5/V2 without vector)
    const catPreds = applyDiversity(
      scoreCandidates(candidates, {
        profiles,
        halfLifeDays: 14,
        rankingWeights: DEFAULT_RANKING_WEIGHTS,
        seenEntityIds: new Set(),
        preferredMetadata: new Map(),
        now: NOW,
      }),
      K
    ).map((i) => i.entityId);

    // 2. Vector-only
    const vecPreds = [...candidates]
      .sort((a, b) => (semMap.get(b.entityId) ?? 0) - (semMap.get(a.entityId) ?? 0))
      .slice(0, K)
      .map((i) => i.entityId);

    // 3. Hybrid (Category + Vector)
    const hybPreds = applyDiversity(
      scoreCandidates(candidates, {
        profiles,
        halfLifeDays: 14,
        rankingWeights: DEFAULT_RANKING_WEIGHTS,
        seenEntityIds: new Set(),
        preferredMetadata: new Map(),
        semanticSimByEntityId: semMap,
        now: NOW,
      }),
      K
    ).map((i) => i.entityId);

    const holdout = new Set(c.holdoutEntityIds);
    catRecall += catPreds.filter((id) => holdout.has(id)).length / holdout.size;
    vecRecall += vecPreds.filter((id) => holdout.has(id)).length / holdout.size;
    hybRecall += hybPreds.filter((id) => holdout.has(id)).length / holdout.size;
  }

  const n = cases.length;
  const md = `# V4 Semantic & Hybrid Evaluation Report

**Date:** ${new Date().toISOString().slice(0, 10)}  
**Scenario:** Cross-category / label-mismatch retrieval (${n} users, ${catalog.length} catalog items, K = ${K})

| Mode | Recall@${K} |
|---|---:|
| **Category-only** | ${(catRecall / n).toFixed(4)} |
| **Vector-only** | ${(vecRecall / n).toFixed(4)} |
| **Hybrid (Category + Vector)** | ${(hybRecall / n).toFixed(4)} |

## Embedding Cost Measurement
- Average tokens per entity: **${avgTokensPerEntity.toFixed(1)} tokens**
- Local semantic encoder (\`v4-text-384\`): **\$${localCostPer1k.toFixed(4)} / 1k entities**
- External API reference (\`text-embedding-3-small\` @ \$0.02/1M tokens): **\$${externalRefCostPer1k.toFixed(5)} / 1k entities** (capped via \`--max-cost-usd\` in \`scripts/backfill-embeddings.ts\` and skipped on unchanged \`sourceHash\`).
`;

  const docsDir = path.resolve(__dirname, "../../docs");
  fs.mkdirSync(docsDir, { recursive: true });
  fs.writeFileSync(path.join(docsDir, "evaluation-v4.md"), md, "utf8");
  console.log(md);
}

main();
