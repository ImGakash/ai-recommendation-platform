import type { Prisma } from "@prisma/client";
import prisma from "../lib/prisma";

export async function recordAuditLog(params: {
  tenantId: string;
  actorKeyType: string;
  action: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
}) {
  return prisma.auditLog.create({
    data: {
      tenantId: params.tenantId,
      actorKeyType: params.actorKeyType,
      action: params.action,
      ...(params.targetId !== undefined ? { targetId: params.targetId } : {}),
      ...(params.metadata !== undefined
        ? { metadata: params.metadata as Prisma.InputJsonValue }
        : {}),
    },
  });
}
