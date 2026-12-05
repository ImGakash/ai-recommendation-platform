import prisma from "../src/lib/prisma";
import {
  buildEntityEmbeddingText,
  embedEntityIfChanged,
} from "../src/services/embedding.service";
import { DEFAULT_EMBEDDING_MODEL } from "../src/services/vectorStore.service";

const COST_PER_1K_TOKENS_USD = Number(process.env.EMBEDDING_COST_PER_1K_TOKENS_USD || 0);

async function main() {
  const args = process.argv.slice(2);
  const limitArg = args.find((a) => a.startsWith("--limit="));
  const modelArg = args.find((a) => a.startsWith("--model="));
  const maxCostArg = args.find((a) => a.startsWith("--max-cost-usd="));

  const limit = limitArg ? Number(limitArg.split("=")[1]) : 500;
  const model = modelArg ? String(modelArg.split("=")[1]) : DEFAULT_EMBEDDING_MODEL;
  const maxCostUsd = maxCostArg ? Number(maxCostArg.split("=")[1]) : 1.0;

  const entities = await prisma.entity.findMany({
    orderBy: { createdAt: "asc" },
    take: limit,
  });

  let embeddedCount = 0;
  let skippedCount = 0;
  let totalEstimatedTokens = 0;
  let estimatedCostUsd = 0;

  for (const entity of entities) {
    const text = buildEntityEmbeddingText(entity);
    const estTokens = Math.max(1, Math.ceil(text.length / 4));
    const nextCost = estimatedCostUsd + (estTokens / 1000) * COST_PER_1K_TOKENS_USD;

    if (nextCost > maxCostUsd) {
      console.warn(`Stopping backfill: cost cap $${maxCostUsd.toFixed(4)} reached.`);
      break;
    }

    const res = await embedEntityIfChanged(entity.tenantId, entity, model);
    if (res.embedded) {
      embeddedCount += 1;
      totalEstimatedTokens += estTokens;
      estimatedCostUsd = nextCost;
    } else {
      skippedCount += 1;
    }
  }

  console.log(
    JSON.stringify({
      model,
      scanned: entities.length,
      embeddedCount,
      skippedCount,
      totalEstimatedTokens,
      estimatedCostUsd,
    })
  );
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
