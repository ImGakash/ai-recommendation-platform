import { Router } from "express";
import { ExperimentInputSchema } from "@ai-platform/shared";
import { AppError } from "../lib/errors";
import {
  createExperiment,
  getTenantAnalyticsOverview,
  listExperiments,
} from "../services/analytics.service";

const router = Router();

router.get("/overview", async (req, res, next) => {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) throw new AppError(401, "MISSING_TENANT", "Tenant context missing");

    const data = await getTenantAnalyticsOverview(tenantId);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get("/experiments", async (req, res, next) => {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) throw new AppError(401, "MISSING_TENANT", "Tenant context missing");

    const data = await listExperiments(tenantId);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post("/experiments", async (req, res, next) => {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) throw new AppError(401, "MISSING_TENANT", "Tenant context missing");

    const { name, variants } = ExperimentInputSchema.parse(req.body);
    const data = await createExperiment(tenantId, name, variants);
    res.status(201).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default router;
