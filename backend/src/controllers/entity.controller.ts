import type { NextFunction, Request, Response } from "express";
import {
  BulkEntitiesInputSchema,
  EntityInputSchema,
  PaginationQuerySchema,
  RecommendationsQuerySchema,
} from "@ai-platform/shared";
import {
  bulkUpsertEntities,
  getAllEntities,
  upsertEntity,
} from "../services/entity.service";
import { findSimilarEntities } from "../services/search.service";
import { AppError } from "../lib/errors";

export async function addEntity(req: Request, res: Response, next: NextFunction) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const input = EntityInputSchema.parse(req.body);
    const entity = await upsertEntity(tenantId, input);

    res.status(201).json({
      success: true,
      data: entity,
    });
  } catch (err) {
    next(err);
  }
}

export async function bulkAddEntities(req: Request, res: Response, next: NextFunction) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const { entities } = BulkEntitiesInputSchema.parse(req.body);
    const saved = await bulkUpsertEntities(tenantId, entities);

    res.status(201).json({
      success: true,
      data: saved,
    });
  } catch (err) {
    next(err);
  }
}

export async function fetchEntities(req: Request, res: Response, next: NextFunction) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const { limit, cursor } = PaginationQuerySchema.parse(req.query);
    const result = await getAllEntities(tenantId, limit, cursor);

    res.json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

export async function fetchSimilarEntities(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const { entityId } = req.params;
    if (typeof entityId !== "string" || !entityId.trim()) {
      throw new AppError(422, "VALIDATION_ERROR", "entityId parameter is required");
    }

    const { limit } = RecommendationsQuerySchema.parse(req.query);
    const result = await findSimilarEntities(tenantId, entityId.trim(), limit);

    res.json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}
