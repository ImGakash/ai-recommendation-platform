import type { NextFunction, Request, Response } from "express";
import { SearchInputSchema } from "@ai-platform/shared";
import { AppError } from "../lib/errors";
import { semanticSearch } from "../services/search.service";

export async function searchEntities(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const { query, limit } = SearchInputSchema.parse(req.body);
    const result = await semanticSearch(tenantId, query, limit);

    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}
