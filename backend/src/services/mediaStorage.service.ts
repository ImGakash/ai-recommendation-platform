import { createHmac, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import prisma from "../lib/prisma";
import { AppError } from "../lib/errors";

const STORAGE_ROOT = path.resolve(__dirname, "../../.storage");

function getSigningSecret(): string {
  return process.env.MEDIA_SIGNING_SECRET || "dev-media-signing-secret";
}

export function createSignedMediaUrl(storageKey: string, ttlSeconds = 300): string {
  const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = createHmac("sha256", getSigningSecret())
    .update(`${storageKey}:${expires}`)
    .digest("hex");
  return `/inputs/media?key=${encodeURIComponent(storageKey)}&expires=${expires}&sig=${sig}`;
}

export async function storeMediaAsset(params: {
  tenantId: string;
  modality: "image" | "voice";
  mimeType: string;
  ext: string;
  buffer: Buffer;
  entityId?: string;
}) {
  const assetId = randomUUID();
  const storageKey = `${params.tenantId}/${params.modality}/${assetId}.${params.ext}`;
  const fullPath = path.join(STORAGE_ROOT, storageKey);

  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, params.buffer);

  const asset = await prisma.mediaAsset.create({
    data: {
      id: assetId,
      tenantId: params.tenantId,
      storageKey,
      mimeType: params.mimeType,
      sizeBytes: params.buffer.length,
      modality: params.modality,
      ...(params.entityId !== undefined ? { entityId: params.entityId } : {}),
    },
  });

  return {
    asset,
    signedUrl: createSignedMediaUrl(storageKey),
  };
}

export function readStoredMediaBytes(storageKey: string): Buffer {
  const fullPath = path.join(STORAGE_ROOT, storageKey);
  if (!fs.existsSync(fullPath)) {
    throw new AppError(404, "MEDIA_NOT_FOUND", "Stored media file not found");
  }
  return fs.readFileSync(fullPath);
}

export async function deleteMediaAsset(tenantId: string, assetId: string) {
  const asset = await prisma.mediaAsset.findFirst({
    where: { id: assetId, tenantId },
  });
  if (!asset) {
    throw new AppError(404, "MEDIA_NOT_FOUND", "Media asset not found");
  }

  const fullPath = path.join(STORAGE_ROOT, asset.storageKey);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }

  await prisma.mediaAsset.delete({ where: { id: asset.id } });
  return { deleted: true, id: asset.id };
}
