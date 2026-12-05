import type { NextFunction, Request, Response } from "express";
import { AppError } from "../lib/errors";
import {
  getJobStatus,
  replayDeadLetterJob,
} from "../services/jobWorker.service";

export async function fetchJobStatus(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const { id } = req.params;
    if (typeof id !== "string" || !id.trim()) {
      throw new AppError(422, "VALIDATION_ERROR", "Job id is required");
    }

    const job = await getJobStatus(tenantId, id.trim());
    res.json({ success: true, data: job });
  } catch (err) {
    next(err);
  }
}

export async function replayJob(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const { id } = req.params;
    if (typeof id !== "string" || !id.trim()) {
      throw new AppError(422, "VALIDATION_ERROR", "Job id is required");
    }

    const job = await replayDeadLetterJob(tenantId, id.trim());
    res.json({ success: true, data: job });
  } catch (err) {
    next(err);
  }
}
