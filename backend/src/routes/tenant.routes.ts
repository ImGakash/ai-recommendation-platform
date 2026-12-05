import { Router } from "express";
import {
  fetchTenantSettings,
  saveTenantSettings,
} from "../controllers/tenant.controller";
import { AppError } from "../lib/errors";
import { rotateTenantKeys } from "../services/compliance.service";

const router = Router();

router.get("/settings", fetchTenantSettings);
router.put("/settings", saveTenantSettings);
router.post("/keys/rotate", async (req, res, next) => {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    const keys = await rotateTenantKeys(tenantId, req.keyType ?? "secret");
    res.status(201).json({ success: true, data: keys });
  } catch (err) {
    next(err);
  }
});

export default router;
