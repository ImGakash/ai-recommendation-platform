import { Router } from "express";
import { UserTokenRequestSchema } from "@ai-platform/shared";
import { AppError } from "../lib/errors";
import { requireSecretKey } from "../middleware/tenant";
import { issueUserToken } from "../services/auth.service";

const router = Router();

router.post("/user-token", requireSecretKey, async (req, res, next) => {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const { userId, ttlSeconds } = UserTokenRequestSchema.parse(req.body);
    const issued = await issueUserToken(tenantId, userId, ttlSeconds);

    res.status(201).json({ success: true, data: issued });
  } catch (err) {
    next(err);
  }
});

export default router;
