import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import prisma from "../lib/prisma";
import { AppError } from "../lib/errors";

interface UserTokenPayload {
  sub: string;
  tid: string;
  exp: number;
}

function base64UrlEncode(data: string | Buffer): string {
  return Buffer.from(data)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(str: string): string {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  return Buffer.from(str.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64").toString(
    "utf8"
  );
}

export async function ensureTenantTokenSecret(tenantId: string): Promise<string> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { tokenSecret: true },
  });
  if (tenant?.tokenSecret) return tenant.tokenSecret;

  const secret = randomBytes(32).toString("hex");
  await prisma.tenant.update({
    where: { id: tenantId },
    data: { tokenSecret: secret },
  });
  return secret;
}

export async function issueUserToken(
  tenantId: string,
  userId: string,
  ttlSeconds = 900
): Promise<{ token: string; expiresAt: string }> {
  const secret = await ensureTenantTokenSecret(tenantId);
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload: UserTokenPayload = { sub: userId, tid: tenantId, exp };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(
    createHmac("sha256", secret).update(encoded).digest()
  );

  return {
    token: `${encoded}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyUserToken(
  token: string,
  tenantId: string,
  tokenSecret: string
): UserTokenPayload {
  const parts = token.split(".");
  if (parts.length !== 2) {
    throw new AppError(401, "INVALID_USER_TOKEN", "Malformed user token");
  }
  const [encoded, sig] = parts as [string, string];
  if (!tokenSecret) {
    throw new AppError(401, "INVALID_USER_TOKEN", "Tenant token secret not initialized");
  }

  const expectedSig = base64UrlEncode(
    createHmac("sha256", tokenSecret).update(encoded).digest()
  );
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    throw new AppError(401, "INVALID_USER_TOKEN", "Invalid user token signature");
  }

  let parsed: UserTokenPayload;
  try {
    parsed = JSON.parse(base64UrlDecode(encoded)) as UserTokenPayload;
  } catch {
    throw new AppError(401, "INVALID_USER_TOKEN", "Invalid user token payload");
  }

  if (parsed.tid !== tenantId) {
    throw new AppError(401, "INVALID_USER_TOKEN", "Token tenant mismatch");
  }
  if (typeof parsed.exp !== "number" || parsed.exp < Math.floor(Date.now() / 1000)) {
    throw new AppError(401, "EXPIRED_USER_TOKEN", "User token expired");
  }
  if (!parsed.sub) {
    throw new AppError(401, "INVALID_USER_TOKEN", "Token subject missing");
  }

  return parsed;
}

export function assertUserScope(req: Request, targetUserId: string) {
  if (req.keyType === "publishable" && req.tokenUserId !== targetUserId) {
    throw new AppError(
      403,
      "FORBIDDEN_USER_SCOPE",
      "Publishable key cannot access or mutate another user's data"
    );
  }
}
