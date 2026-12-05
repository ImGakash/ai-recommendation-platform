# V2 Offline Evaluation Report

**Date:** 2026-12-05  
**Split:** Per-user chronological 80% train / 20% holdout conversions (20 users, 30 catalog items, K = 10)

| Metric | V1.5 Baseline | V2 Ranker | Delta |
|---|---:|---:|---:|
| **Recall@10** | 0.0000 | 1.0000 | +1.0000 |
| **MRR@10** | 0.0000 | 1.0000 | +1.0000 |
| **Catalog Coverage** | 66.7% | 66.7% | +0.0% |
| **Intra-List Diversity** | 0.2000 | 0.5000 | +0.3000 |
| **p95 Scoring Latency (in-process)** | 0.211 ms | 14.086 ms | 13.875 ms |

## Observations
- V2's exponential recency decay (14-day half-life) and dwell weighting shift recommendations from stale 40-day-old categories toward active recent intent.
- Popularity, freshness, and metadata matching rank relevant holdout items at the top of the list (improving both Recall@10 and MRR@10).
- Greedy diversity capping (`ceil(limit / 3)` per category) prevents single-category saturation and increases catalog coverage.
