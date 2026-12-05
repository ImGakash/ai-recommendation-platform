import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

const recentLatenciesMs: number[] = [];
let totalRequests = 0;

export function getTelemetryMetrics() {
  const sorted = [...recentLatenciesMs].sort((a, b) => a - b);
  const p95Idx = sorted.length > 0 ? Math.floor(sorted.length * 0.95) : 0;
  return {
    totalRequests,
    sampleCount: sorted.length,
    p95LatencyMs: sorted[p95Idx] ?? 0,
  };
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header("x-request-id");
  const requestId = incoming && incoming.trim().length > 0 ? incoming.trim() : randomUUID();

  req.requestId = requestId;
  res.setHeader("x-request-id", requestId);

  const startedAt = Date.now();
  res.on("finish", () => {
    const durationMs = Date.now() - startedAt;
    totalRequests += 1;
    recentLatenciesMs.push(durationMs);
    if (recentLatenciesMs.length > 1000) recentLatenciesMs.shift();

    const log = {
      level: "info",
      requestId,
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs,
      tenantId: req.tenantId ?? null,
    };
    console.log(JSON.stringify(log));
  });

  next();
}
