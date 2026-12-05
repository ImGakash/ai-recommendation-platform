import type { NextFunction, Request, Response } from "express";
import { ImageInputSchema, VoiceInputSchema } from "@ai-platform/shared";
import { AppError } from "../lib/errors";
import { enqueueJob } from "../services/jobWorker.service";
import {
  decodeAndValidateMedia,
  enforceTenantMediaQuota,
} from "../services/mediaGuardrails.service";
import {
  deleteMediaAsset,
  storeMediaAsset,
} from "../services/mediaStorage.service";

export async function submitImageInput(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const input = ImageInputSchema.parse(req.body);
    const { buffer, sniffed } = decodeAndValidateMedia(input.dataBase64, "image");
    await enforceTenantMediaQuota(tenantId, buffer.length);

    const { asset } = await storeMediaAsset({
      tenantId,
      modality: "image",
      mimeType: sniffed.mimeType,
      ext: sniffed.ext,
      buffer,
      ...(input.entityId ? { entityId: input.entityId } : {}),
    });

    const job = await enqueueJob(tenantId, "image_inference", {
      assetId: asset.id,
      storageKey: asset.storageKey,
      mimeType: sniffed.mimeType,
      action: input.action,
      ...(input.entityId ? { entityId: input.entityId } : {}),
      ...(input.category ? { category: input.category } : {}),
      ...(input.userId ? { userId: input.userId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      limit: input.limit,
    });

    res.status(202).json({
      success: true,
      data: {
        jobId: job.id,
        assetId: asset.id,
        status: job.status,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function submitVoiceInput(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const input = VoiceInputSchema.parse(req.body);
    const { buffer, sniffed } = decodeAndValidateMedia(
      input.dataBase64,
      "voice",
      input.durationSeconds
    );
    await enforceTenantMediaQuota(tenantId, buffer.length);

    const { asset } = await storeMediaAsset({
      tenantId,
      modality: "voice",
      mimeType: sniffed.mimeType,
      ext: sniffed.ext,
      buffer,
    });

    const job = await enqueueJob(tenantId, "voice_inference", {
      assetId: asset.id,
      storageKey: asset.storageKey,
      mimeType: sniffed.mimeType,
      action: input.action,
      ...(input.userId ? { userId: input.userId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      limit: input.limit,
    });

    res.status(202).json({
      success: true,
      data: {
        jobId: job.id,
        assetId: asset.id,
        status: job.status,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function removeMediaAsset(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const { assetId } = req.params;
    if (typeof assetId !== "string" || !assetId.trim()) {
      throw new AppError(422, "VALIDATION_ERROR", "assetId parameter is required");
    }

    const result = await deleteMediaAsset(tenantId, assetId.trim());
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}
