import { AppError } from "../lib/errors";
import prisma from "../lib/prisma";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_VOICE_DURATION_SECONDS = 120;

export type SniffedMedia = {
  mimeType: string;
  ext: string;
};

export function sniffImageMime(buf: Buffer): SniffedMedia | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mimeType: "image/png", ext: "png" };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: "image/jpeg", ext: "jpg" };
  }
  // GIF: GIF87a / GIF89a
  if (buf.subarray(0, 4).toString("ascii") === "GIF8") {
    return { mimeType: "image/gif", ext: "gif" };
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mimeType: "image/webp", ext: "webp" };
  }
  return null;
}

export function sniffAudioMime(buf: Buffer): SniffedMedia | null {
  if (buf.length < 12) return null;
  // WAV: RIFF....WAVE
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WAVE"
  ) {
    return { mimeType: "audio/wav", ext: "wav" };
  }
  // MP3: ID3 or frame sync FF FB / FF F3 / FF F2
  if (
    buf.subarray(0, 3).toString("ascii") === "ID3" ||
    (buf[0] === 0xff && (buf[1] === 0xfb || buf[1] === 0xf3 || buf[1] === 0xf2))
  ) {
    return { mimeType: "audio/mpeg", ext: "mp3" };
  }
  // OGG: OggS
  if (buf.subarray(0, 4).toString("ascii") === "OggS") {
    return { mimeType: "audio/ogg", ext: "ogg" };
  }
  // WebM: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { mimeType: "audio/webm", ext: "webm" };
  }
  return null;
}

export async function enforceTenantMediaQuota(tenantId: string, incomingBytes: number) {
  const quota = Number(process.env.TENANT_MEDIA_QUOTA_BYTES || 50 * 1024 * 1024);
  const agg = await prisma.mediaAsset.aggregate({
    where: { tenantId },
    _sum: { sizeBytes: true },
  });
  const used = agg._sum.sizeBytes ?? 0;
  if (used + incomingBytes > quota) {
    throw new AppError(429, "MEDIA_QUOTA_EXCEEDED", "Tenant media storage quota exceeded");
  }
}

export function decodeAndValidateMedia(
  dataBase64: string,
  modality: "image" | "voice",
  durationSeconds?: number
): { buffer: Buffer; sniffed: SniffedMedia } {
  const cleanB64 = dataBase64.replace(/^data:[^;]+;base64,/, "");
  const buffer = Buffer.from(cleanB64, "base64");

  if (buffer.length === 0) {
    throw new AppError(422, "INVALID_MEDIA", "Decoded media buffer is empty");
  }

  const maxBytes = modality === "image" ? MAX_IMAGE_BYTES : MAX_AUDIO_BYTES;
  if (buffer.length > maxBytes) {
    throw new AppError(413, "MEDIA_TOO_LARGE", `${modality} exceeds max size`);
  }

  if (
    modality === "voice" &&
    durationSeconds !== undefined &&
    durationSeconds > MAX_VOICE_DURATION_SECONDS
  ) {
    throw new AppError(422, "VOICE_TOO_LONG", "Voice input exceeds max duration");
  }

  const sniffed =
    modality === "image" ? sniffImageMime(buffer) : sniffAudioMime(buffer);
  if (!sniffed) {
    throw new AppError(
      422,
      "UNSUPPORTED_MEDIA_TYPE",
      `Unsupported or invalid ${modality} content`
    );
  }

  return { buffer, sniffed };
}
