import type { NextFunction, Request, Response } from "express";
import { BatchEventsInputSchema, EventInputSchema } from "@ai-platform/shared";
import { processEvent } from "../services/event.service";
import { assertUserScope } from "../services/auth.service";
import { AppError } from "../lib/errors";

export async function trackEvent(req: Request, res: Response, next: NextFunction) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const input = EventInputSchema.parse(req.body);
    assertUserScope(req, input.userId);

    const event = await processEvent(tenantId, input);

    res.status(201).json({
      success: true,
      data: event,
    });
  } catch (err) {
    next(err);
  }
}

export async function trackEventsBatch(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const tenantId = req.tenantId;
    if (!tenantId) {
      throw new AppError(401, "MISSING_TENANT", "Tenant context missing");
    }

    const { events } = BatchEventsInputSchema.parse(req.body);
    for (const ev of events) {
      assertUserScope(req, ev.userId);
    }

    const saved = [];
    for (const ev of events) {
      saved.push(await processEvent(tenantId, ev));
    }

    res.status(201).json({
      success: true,
      data: { count: saved.length, events: saved },
    });
  } catch (err) {
    next(err);
  }
}
