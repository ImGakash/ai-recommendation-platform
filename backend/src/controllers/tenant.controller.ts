import type { NextFunction, Request, Response } from "express";
import { TenantSettingsSchema } from "@ai-platform/shared";
import { AppError } from "../lib/errors";
import {
  getTenantSettings,
  updateTenantSettings,
} from "../services/tenantSettings.service";

export async function fetchTenantSettings(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const settings = await getTenantSettings(tenantId);
    res.json({ success: true, data: settings });
  } catch (err) {
    next(err);
  }
}

export async function saveTenantSettings(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const patch = TenantSettingsSchema.parse(req.body);
    const updated = await updateTenantSettings(tenantId, patch);

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}
