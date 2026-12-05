import type { NextFunction, Request, Response } from "express";

interface WindowBucket {
  count: number;
  resetAt: number;
}

const WINDOW_MS = 60_000;
const buckets = new Map<string, WindowBucket>();

export function resetRateLimits() {
  buckets.clear();
}

export function tenantRateLimit(req: Request, res: Response, next: NextFunction) {
  const maxRequests = Number(process.env.RATE_LIMIT_MAX || 300);
  const key = req.tenantId ?? req.ip ?? "anonymous";
  const now = Date.now();

  let bucket = buckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + WINDOW_MS };
    buckets.set(key, bucket);
  }

  bucket.count += 1;

  if (bucket.count > maxRequests) {
    res.status(429).json({
      success: false,
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests for tenant",
        requestId: req.requestId ?? "unknown",
      },
    });
    return;
  }

  next();
}
