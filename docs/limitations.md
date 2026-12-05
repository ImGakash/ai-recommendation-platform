# Known Limitations & Verification Status

This document records what is verified, what is weakly validated, and what is known broken across V1.5 through V6. All integration tests and offline evaluations run against synthetic fixtures, not production traffic.

## Integration Test Coverage

| Suite | Status | Verified Count | Notes |
| :--- | :--- | :--- | :--- |
| V1.5 (`test/integration/v1_5.test.ts`) | Verified | 6 / 6 passed | Multi-tenancy, `x-api-key` auth, atomic profile updates, pagination, SDK end-to-end. |
| V2 (`test/integration/v2_ranking.test.ts`) | Verified | 5 / 5 passed | Tenant ranking weights, bounded dwell, exponential decay, diversity, cold-start fallback, replay invariant. |
| V3 (`test/integration/v3_intent.test.ts`) | Verified | 2 / 2 passed | Session isolation, session intent override, SDK `sessionId` propagation. |
| V4 Infra (`test/integration/v4_infra.test.ts`) | Verified | 3 / 3 passed | `pgvector` extension, HNSW cosine index, 384-dim check, tenant/model isolation, `FOR UPDATE SKIP LOCKED` job worker. |
| V4 Semantic (`test/integration/v4_semantic.test.ts`) | Weak | 3 / 3 passed | See V4 Text Search note below. |
| V5 (`test/integration/v5_multimodal.test.ts`) | Partial | 4 / 5 passed, 1 skipped | Guardrails, voice search, DLQ/replay, SDK voice flow pass. Image search test skipped (Known Broken). |
| V6 (`test/integration/v6_platform.test.ts`) | Verified | 3 / 3 passed | Key-split auth (`pk_`/`sk_`), key rotation, audit logs, identity stitching, analytics, GDPR export/delete. |

**Latest run:** `7 passed (7)` test files, `26 passed | 1 skipped (27)` tests.

## V4 Text Search (Weak Validation)

- **Implementation:** Live Jina `jina-embeddings-v5-text-small`, 384-dim, `pgvector` HNSW cosine index (`EntityEmbedding`).
- **Why validation is WEAK:** `test/integration/v4_semantic.test.ts` uses a 3-item catalog fixture, and the `"zero keyword overlap"` search test query (`"container orchestration"`) shares the literal word `"container"` with the catalog item description (`"Container orchestration with helm and pods"`). It is not a proven zero-overlap semantic test.

## Evaluation Reports

- **`docs/evaluation-v4.md`:** **local-encoder synthetic benchmark — not representative of live provider quality.** The numbers in `docs/evaluation-v4.md` were produced by the deterministic local n-gram encoder before the live Jina embedding provider was connected.
- **`docs/evaluation-v3.md`:** Statistical evaluation (session co-occurrence and Markov transition scoring). No embeddings are involved; valid for what it measures on synthetic session data.
- **General:** All evaluation scripts (`evaluate-v2.ts`, `evaluate-v3.ts`, `evaluate-v4.md`) run on synthetic data, not production traffic.

## V5 Voice Search (Verified)

- **Pipeline:** Audio buffer -> Groq `whisper-large-v3-turbo` STT -> normalized transcript -> `embedText` (`jina-embeddings-v5-text-small`) -> cosine similarity against the text-model `EntityEmbedding` index.
- **Status:** Space-consistent and verified in `test/integration/v5_multimodal.test.ts` (both direct `/inputs/voice` and `SDK.searchByVoice`).

## V5 Image Search (Known Broken)

- **Status:** **KNOWN BROKEN.** The image retrieval test in `test/integration/v5_multimodal.test.ts` is skipped (`it.skip("image retrieval unverified: cross-embedding-space defect, see docs/limitations.md")`).
- **Root causes:**
  1. **Unaligned vector spaces:** `encodeImageToSharedSpace` produces query vectors with `jina-clip-v2` (384-dim), but `searchSimilarByVector` compared them against catalog `EntityEmbedding` vectors produced by `jina-embeddings-v5-text-small` (384-dim). Equal dimensionality does not make cosine similarity meaningful across distinct embedding spaces.
  2. **Masked test failure:** The integration test constructed an invalid PNG with only a `tEXt` chunk and no `IDAT` image data. The live CLIP provider rejected it, and a silent fallback (`extractPngTextChunks`) extracted the `tEXt` chunk and ran text embedding instead of image inference, causing a broken test to pass. That silent fallback has been removed; configured providers now fail closed (throw on error).
- **Required fix (not yet implemented):** Maintain a dual index in `EntityEmbedding` using CLIP's text encoder (`jina-clip-v2`) for catalog entities, and scope image query searches (`model = "jina-clip-v2"`) strictly to that index.
