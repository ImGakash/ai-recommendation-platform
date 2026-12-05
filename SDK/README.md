# `ai-recommendation-sdk`

Thin TypeScript SDK for the AI Personalization & Recommendation Platform.

## Quickstart

```ts
import { AIRecommendationSDK } from "ai-recommendation-sdk";

const sdk = new AIRecommendationSDK();
sdk.init({
  apiKey: process.env.AI_PLATFORM_SECRET_KEY!,
  endpoint: "http://localhost:5000",
});

sdk.identifyUser("user_123");
await sdk.trackEvent({
  eventType: "click",
  entityId: "docker-course",
  category: "devops",
});

const recs = await sdk.getRecommendations({ limit: 10, surface: "home" });
```

## Versioning & Deprecation Policy
- Follows **SemVer** (`MAJOR.MINOR.PATCH`).
- Breaking changes are announced in `CHANGELOG.md` and deprecated methods remain supported for at least one minor release cycle.
