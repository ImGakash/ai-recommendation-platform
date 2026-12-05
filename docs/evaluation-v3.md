# V3 Next-Event Prediction Evaluation

**Date:** 2026-12-05  
**Scenario:** Held-out session next-event prediction (10 users with strong long-term `photography` affinity currently in a `computers -> peripherals` session, predicting `monitor-arm`, K = 5)

| Metric | V2 Baseline | V3 Intent + Co-occurrence | Delta |
|---|---:|---:|---:|
| **Next-Event Recall@5** | 1.0000 | 1.0000 | +0.0000 |
| **Next-Event MRR@5** | 0.2500 | 1.0000 | +0.7500 |

## Observations
- V2 remains anchored to the user's long-term `photography` profile and misses the complementary `desk-setup` item.
- V3 combines `SessionProfile` (30-min half-life), `CategoryTransition` probabilities, and `EntityCooccurrence` lift to override long-term affinity and predict the complementary next item.
