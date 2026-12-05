import type { NextFunction, Request, Response } from "express";
import { getUserProfiles } from "../services/profile.service";
import { AppError } from "../lib/errors";

export async function fetchProfiles(req: Request, res: Response, next: NextFunction) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const { userId } = req.params;
    if (typeof userId !== "string" || !userId.trim()) {
      throw new AppError(422, "VALIDATION_ERROR", "userId parameter is required");
    }

    const profiles = await getUserProfiles(tenantId, userId.trim());

    res.json({
      success: true,
      data: profiles,
    });
  } catch (err) {
    next(err);
  }
}
