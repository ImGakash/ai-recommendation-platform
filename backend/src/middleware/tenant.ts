import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import prisma from "../lib/prisma";
import { verifyUserToken } from "../services/auth.service";
import { AppError } from "../lib/errors";

export function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}

export async function resolveTenant(req: Request, res: Response, next: NextFunction) {
  try {
    const key = req.header("x-api-key");
    const requestId = req.requestId ?? "unknown";

    if (!key || !key.trim()) {
      res.status(401).json({
        success: false,
        error: {
          code: "MISSING_API_KEY",
          message: "x-api-key header is required",
          requestId,
        },
      });
      return;
    }

    const trimmed = key.trim();
    const keyHash = hashApiKey(trimmed);

    const secretTenant = await prisma.tenant.findUnique({
      where: { apiKeyHash: keyHash },
      select: { id: true },
    });

    if (secretTenant) {
      req.tenantId = secretTenant.id;
      req.keyType = "secret";
      next();
      return;
    }

    const pubTenant = await prisma.tenant.findUnique({
      where: { publishableKeyHash: keyHash },
      select: { id: true, tokenSecret: true },
    });

    if (!pubTenant) {
      res.status(401).json({
        success: false,
        error: {
          code: "INVALID_API_KEY",
          message: "Invalid API key",
          requestId,
        },
      });
      return;
    }

    const authHeader = req.header("authorization");
    const bearer = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    if (!bearer) {
      res.status(401).json({
        success: false,
        error: {
          code: "MISSING_USER_TOKEN",
          message: "Authorization: Bearer <userToken> is required for publishable keys",
          requestId,
        },
      });
      return;
    }

    const claims = verifyUserToken(bearer, pubTenant.id, pubTenant.tokenSecret);
    req.tenantId = pubTenant.id;
    req.keyType = "publishable";
    req.tokenUserId = claims.sub;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireSecretKey(req: Request, _res: Response, next: NextFunction) {
  if (req.keyType !== "secret") {
    next(
      new AppError(
        403,
        "FORBIDDEN_KEY_SCOPE",
        "This endpoint requires a secret API key"
      )
    );
    return;
  }
  next();
}
