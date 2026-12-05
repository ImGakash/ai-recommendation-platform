import { Router } from "express";
import { AliasInputSchema } from "@ai-platform/shared";
import { AppError } from "../lib/errors";
import { assertUserScope } from "../services/auth.service";
import { aliasUserIdentity } from "../services/identity.service";

const router = Router();

router.post("/alias", async (req, res, next) => {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const { previousId, userId } = AliasInputSchema.parse(req.body);
    assertUserScope(req, userId);

    const result = await aliasUserIdentity(tenantId, previousId, userId);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

export default router;
