import type { NextFunction, Request, Response } from "express";
import {
  PostRecommendationsInputSchema,
  RecommendationsQuerySchema,
} from "@ai-platform/shared";
import { getRecommendations } from "../services/recommendation.service";
import { assertUserScope } from "../services/auth.service";
import { AppError } from "../lib/errors";

export async function fetchRecommendations(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const { userId } = req.params;
    if (typeof userId !== "string" || !userId.trim()) {
      throw new AppError(422, "VALIDATION_ERROR", "userId parameter is required");
    }
    assertUserScope(req, userId.trim());

    const { limit, surface } = RecommendationsQuerySchema.parse(req.query);
    const recommendations = await getRecommendations(tenantId, userId.trim(), {
      limit,
      surface,
    });

    res.json({
      success: true,
      data: recommendations,
    });
  } catch (err) {
    next(err);
  }
}

export async function postRecommendations(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const input = PostRecommendationsInputSchema.parse(req.body);
    assertUserScope(req, input.userId);
    const recommendations = await getRecommendations(tenantId, input.userId, {
      limit: input.limit,
      surface: input.surface,
      sessionId: input.sessionId,
      currentEntityId: input.currentEntityId,
    });

    res.json({
      success: true,
      data: recommendations,
    });
  } catch (err) {
    next(err);
  }
}
