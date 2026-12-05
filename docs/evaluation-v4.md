# V4 Semantic & Hybrid Evaluation Report

**Date:** 2026-12-05  
**Scenario:** Cross-category / label-mismatch retrieval (4 users, 10 catalog items, K = 5)

| Mode | Recall@5 |
|---|---:|
| **Category-only** | 0.5000 |
| **Vector-only** | 1.0000 |
| **Hybrid (Category + Vector)** | 1.0000 |

## Embedding Cost Measurement
- Average tokens per entity: **16.2 tokens**
- Local semantic encoder (`v4-text-384`): **$0.0000 / 1k entities**
- External API reference (`text-embedding-3-small` @ $0.02/1M tokens): **$0.00032 / 1k entities** (capped via `--max-cost-usd` in `scripts/backfill-embeddings.ts` and skipped on unchanged `sourceHash`).
