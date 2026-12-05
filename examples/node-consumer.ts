import { AIRecommendationSDK } from "ai-recommendation-sdk";

async function main() {
  const endpoint = process.env.API_ENDPOINT || "http://localhost:5000";
  const apiKey = process.env.API_KEY || "ak_live_seed_edtech_001";

  const sdkA = new AIRecommendationSDK();
  sdkA.init({ apiKey, endpoint });
  sdkA.identifyUser("userA");

  const sdkB = new AIRecommendationSDK();
  sdkB.init({ apiKey, endpoint });
  sdkB.identifyUser("userB");

  await sdkA.trackEvent({
    eventType: "view",
    entityId: "k8s-course",
    category: "devops",
  });

  await sdkB.trackEvent({
    eventType: "click",
    entityId: "ts-course",
    category: "frontend",
  });

  const [recsA, recsB] = await Promise.all([
    sdkA.getRecommendations(5),
    sdkB.getRecommendations(5),
  ]);

  console.log("User A recommendations:", JSON.stringify(recsA, null, 2));
  console.log("User B recommendations:", JSON.stringify(recsB, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
