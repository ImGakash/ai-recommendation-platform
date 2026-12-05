import { Router } from "express";
import { AppError } from "../lib/errors";
import { eraseUserData, exportUserData } from "../services/compliance.service";

const router = Router();

router.get("/users/:userId/export", async (req, res, next) => {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) throw new AppError(401, "MISSING_TENANT", "Tenant context missing");

    const { userId } = req.params;
    if (typeof userId !== "string" || !userId.trim()) {
      throw new AppError(422, "VALIDATION_ERROR", "userId parameter is required");
    }

    const data = await exportUserData(tenantId, userId.trim(), req.keyType ?? "secret");
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.delete("/users/:userId", async (req, res, next) => {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) throw new AppError(401, "MISSING_TENANT", "Tenant context missing");

    const { userId } = req.params;
    if (typeof userId !== "string" || !userId.trim()) {
      throw new AppError(422, "VALIDATION_ERROR", "userId parameter is required");
    }

    const data = await eraseUserData(tenantId, userId.trim(), req.keyType ?? "secret");
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default router;
