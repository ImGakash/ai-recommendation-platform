# Embedding Reindex & Model-Swap Procedure

To swap embedding models (for example from `v4-text-384` to `v4-text-384-v2`) with **zero downtime** and **no mixed dimensions in one index**:

1. **Dual-write (new model alongside old):**
   - Keep reads on the current `model` (`v4-text-384`).
   - Run the backfill CLI targeting the new model with a cost cap:
     ```bash
     cd backend
     npx tsx scripts/backfill-embeddings.ts --model=v4-text-384-v2 --limit=1000 --max-cost-usd=1.00
     ```
   - Because `EntityEmbedding` has `@@unique([tenantId, entityId, model])`, new embeddings coexist with old ones without overwriting or interrupting live `/search` or `/recommendations`.
   - If the new model changes vector dimensionality (`dim != 384`), create a new table/column + separate HNSW index before backfilling; never insert different dimensions into `vector(384)`.

2. **Recompute user centroids for the new model:**
   - Recompute `UserSemanticProfile` rows for `model = "v4-text-384-v2"` (`@@unique([tenantId, userId, model])`).

3. **Switch reads:**
   - Update `DEFAULT_EMBEDDING_MODEL` (or `EMBEDDING_MODEL` env var) to `v4-text-384-v2`.

4. **Cleanup:**
   - Once verified, delete old `EntityEmbedding` and `UserSemanticProfile` rows where `model = 'v4-text-384'`.
