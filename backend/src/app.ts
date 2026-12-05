import "dotenv/config";
import express from "express";
// import cors from "cors"; // Browser path deferred to V6 (DECISIONS.MD A.1)

import { getTelemetryMetrics, requestIdMiddleware } from "./middleware/requestId";
import { requireSecretKey, resolveTenant } from "./middleware/tenant";
import { tenantRateLimit } from "./middleware/rateLimit";
import { errorHandler } from "./middleware/errorHandler";
import eventRoutes from "./routes/event.routes";
import entityRoutes from "./routes/entity.routes";
import recommendationRoutes from "./routes/recommendation.routes";
import profileRoutes from "./routes/profile.routes";
import tenantRoutes from "./routes/tenant.routes";
import searchRoutes from "./routes/search.routes";
import inputRoutes from "./routes/input.routes";
import jobRoutes from "./routes/job.routes";
import authRoutes from "./routes/auth.routes";
import identityRoutes from "./routes/identity.routes";
import analyticsRoutes from "./routes/analytics.routes";
import complianceRoutes from "./routes/compliance.routes";

export const app = express();

// app.use(cors()); // Browser path deferred to V6 (DECISIONS.MD A.1)
app.use(express.json({ limit: "15mb" }));
app.use(requestIdMiddleware);

app.get("/", (_req, res) => {
  res.json({
    success: true,
    data: { message: "AI Personalization Platform API Running" },
  });
});

app.get("/health", (_req, res) => {
  res.json({
    success: true,
    data: { status: "ok" },
  });
});

app.get("/metrics", (_req, res) => {
  res.json({
    success: true,
    data: getTelemetryMetrics(),
  });
});

app.use(resolveTenant);
app.use(tenantRateLimit);

// User-scoped routes (accessible with publishable key + user token, or secret key)
app.use("/events", eventRoutes);
app.use("/recommendations", recommendationRoutes);
app.use("/identity", identityRoutes);
app.use("/inputs", inputRoutes);

// Secret-key-only routes
app.use("/auth", requireSecretKey, authRoutes);
app.use("/entities", requireSecretKey, entityRoutes);
app.use("/profiles", requireSecretKey, profileRoutes);
app.use("/tenant", requireSecretKey, tenantRoutes);
app.use("/search", requireSecretKey, searchRoutes);
app.use("/jobs", requireSecretKey, jobRoutes);
app.use("/analytics", requireSecretKey, analyticsRoutes);
app.use("/compliance", requireSecretKey, complianceRoutes);

app.use(errorHandler);

const PORT = Number(process.env.PORT || 5000);

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running on ${PORT}`);
  });
}

export default app;
