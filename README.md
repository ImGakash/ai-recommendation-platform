# AI Recommendation & Personalization Platform

A multi-tenant personalization backend and TypeScript SDK built with Express, Prisma 7, PostgreSQL (`pgvector`), and Zod-validated shared contracts (`@ai-platform/shared`).

## Architecture

```mermaid
flowchart LR
  SDK["TypeScript SDK (pk_ / sk_)"] --> API["Express API + Auth / Rate Limit"]
  API --> PG["PostgreSQL + pgvector (Supabase)"]
  API --> Jobs["EmbeddingJob Queue (SKIP LOCKED)"]
  Jobs --> JinaText["Jina Text Embeddings (jina-embeddings-v5-text-small)"]
  Jobs --> GroqSTT["Groq Whisper STT (whisper-large-v3-turbo)"]
  JinaText --> PG
  GroqSTT --> JinaText
```

## Quickstart

1. **Install dependencies & build:**
   ```bash
   npm install
   npm run build
   ```

2. **Configure environment:**
   Copy `backend/.env.example` to `backend/.env` and set `DATABASE_URL`, plus provider credentials (`EMBEDDING_API_URL`, `EMBEDDING_API_KEY`, `STT_API_URL`, `STT_API_KEY`) or set `PROVIDER_MODE=local` for offline deterministic text encoding.

3. **Apply migrations & seed:**
   ```bash
   cd backend
   npx prisma migrate deploy
   npx tsx prisma/seed.ts
   ```

4. **Start the server:**
   ```bash
   npm run start --workspace=backend
   ```

5. **Run integration tests:**
   ```bash
   npm test
   ```

## Capability Status

| Capability | Version | Status | Notes |
| :--- | :--- | :--- | :--- |
| Multi-tenancy, `x-api-key` auth, atomic profiles, SDK | V1.5 | Verified | 6/6 integration tests passing (`v1_5.test.ts`). |
| Multi-signal ranking, decay, diversity, cold-start, replay | V2 | Verified | 5/5 integration tests passing (`v2_ranking.test.ts`). |
| Session tracking & Markov/co-occurrence intent scoring | V3 | Verified | 2/2 integration tests passing (`v3_intent.test.ts`). |
| `pgvector` HNSW index & `SKIP LOCKED` job worker | V4 | Verified | 3/3 infrastructure tests passing (`v4_infra.test.ts`). |
| Semantic text search (`jina-embeddings-v5-text-small`) | V4 | Weak | 3/3 tests pass (`v4_semantic.test.ts`), but 3-item fixture shares `"container"` with query. |
| Voice search (Groq `whisper-large-v3-turbo` -> text index) | V5 | Verified | Space-consistent transcript -> text embedding path passes (`v5_multimodal.test.ts`). |
| Media guardrails, local storage, DLQ & job replay | V5 | Verified | Verified in `v5_multimodal.test.ts`. |
| Image search (`jina-clip-v2`) | V5 | Known-broken | Cross-space comparison (`jina-clip-v2` vs `jina-embeddings-v5-text-small`); test skipped. |
| Key-split auth (`pk_`/`sk_`), audit, analytics, GDPR, identity stitch | V6 | Verified | 3/3 integration tests passing (`v6_platform.test.ts`). |

See [docs/limitations.md](docs/limitations.md) for full verification details, root causes, and required fixes.

## Design Decisions

- **Fail-closed external providers:** When `EMBEDDING_API_URL` or `CLIP_API_URL` is configured (and `PROVIDER_MODE` is not `"local"`), provider failures throw rather than silently falling back to a local encoder.
- **Model provenance in `EntityEmbedding`:** `DEFAULT_EMBEDDING_MODEL` derives from `EMBEDDING_MODEL` (`jina-embeddings-v5-text-small` when external, `local-text-384` when local).
- **Postgres-native job queue:** Async embedding and multimodal jobs use `EmbeddingJob` with `FOR UPDATE SKIP LOCKED` and dead-letter replay (`POST /jobs/:id/replay`) without an external broker.
- **Key-split authentication:** Public keys (`pk_`) are restricted to event ingestion and read-only recommendations/search; secret keys (`sk_`) are required for catalog writes, tenant settings, compliance, analytics, and key rotation.
