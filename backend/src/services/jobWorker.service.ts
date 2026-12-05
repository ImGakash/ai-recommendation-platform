import type { EmbeddingJob, Prisma } from "@prisma/client";
import prisma from "../lib/prisma";
import { AppError } from "../lib/errors";

export type JobHandler = (job: EmbeddingJob) => Promise<Record<string, unknown> | void>;

const DEFAULT_JOB_TIMEOUT_MS = Number(process.env.JOB_TIMEOUT_MS || 45_000);

export async function enqueueJob(
  tenantId: string,
  type: string,
  payload: Record<string, unknown>,
  maxAttempts = 3
): Promise<EmbeddingJob> {
  return prisma.embeddingJob.create({
    data: {
      tenantId,
      type,
      payload: payload as Prisma.InputJsonValue,
      status: "pending",
      maxAttempts,
      runAfter: new Date(),
    },
  });
}

export async function claimNextJob(
  tenantId?: string,
  jobId?: string
): Promise<EmbeddingJob | null> {
  const now = new Date();
  if (jobId) {
    const rows = await prisma.$queryRaw<EmbeddingJob[]>`
      UPDATE "EmbeddingJob"
      SET
        "status" = 'processing',
        "attempts" = "attempts" + 1,
        "updatedAt" = ${now}
      WHERE "id" = ${jobId}
        AND "status" = 'pending'
      RETURNING *
    `;
    return rows[0] ?? null;
  }

  if (tenantId) {
    const rows = await prisma.$queryRaw<EmbeddingJob[]>`
      UPDATE "EmbeddingJob"
      SET
        "status" = 'processing',
        "attempts" = "attempts" + 1,
        "updatedAt" = ${now}
      WHERE "id" = (
        SELECT "id"
        FROM "EmbeddingJob"
        WHERE "status" = 'pending'
          AND "tenantId" = ${tenantId}
          AND "runAfter" <= ${now}
        ORDER BY "createdAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING *
    `;
    return rows[0] ?? null;
  }

  const rows = await prisma.$queryRaw<EmbeddingJob[]>`
    UPDATE "EmbeddingJob"
    SET
      "status" = 'processing',
      "attempts" = "attempts" + 1,
      "updatedAt" = ${now}
    WHERE "id" = (
      SELECT "id"
      FROM "EmbeddingJob"
      WHERE "status" = 'pending'
        AND "runAfter" <= ${now}
      ORDER BY "createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING *
  `;
  return rows[0] ?? null;
}

async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Job timed out after ${timeoutMs}ms`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function processOneJob(
  handlers: Record<string, JobHandler>,
  tenantId?: string,
  jobId?: string
): Promise<{ processed: boolean; jobId?: string; status?: string }> {
  const job = await claimNextJob(tenantId, jobId);
  if (!job) {
    return { processed: false };
  }

  const handler = handlers[job.type];
  if (!handler) {
    await prisma.embeddingJob.update({
      where: { id: job.id },
      data: {
        status: "dead_letter",
        deadLetteredAt: new Date(),
        lastError: `No handler registered for job type "${job.type}"`,
      },
    });
    return { processed: true, jobId: job.id, status: "dead_letter" };
  }

  try {
    const result = await runWithTimeout(handler(job), DEFAULT_JOB_TIMEOUT_MS);
    await prisma.embeddingJob.update({
      where: { id: job.id },
      data: {
        status: "completed",
        lastError: null,
        ...(result ? { result: result as Prisma.InputJsonValue } : {}),
      },
    });
    return { processed: true, jobId: job.id, status: "completed" };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const shouldRetry = job.attempts < job.maxAttempts;
    const backoffMs = Math.pow(2, job.attempts) * 5_000;

    await prisma.embeddingJob.update({
      where: { id: job.id },
      data: {
        status: shouldRetry ? "pending" : "dead_letter",
        lastError: message.slice(0, 1000),
        ...(shouldRetry
          ? { runAfter: new Date(Date.now() + backoffMs) }
          : { deadLetteredAt: new Date() }),
      },
    });
    return {
      processed: true,
      jobId: job.id,
      status: shouldRetry ? "pending" : "dead_letter",
    };
  }
}

export async function getJobStatus(tenantId: string, jobId: string) {
  const job = await prisma.embeddingJob.findFirst({
    where: { id: jobId, tenantId },
  });
  if (!job) {
    throw new AppError(404, "JOB_NOT_FOUND", `Job "${jobId}" not found`);
  }
  return job;
}

export async function replayDeadLetterJob(tenantId: string, jobId: string) {
  const job = await prisma.embeddingJob.findFirst({
    where: { id: jobId, tenantId },
  });
  if (!job) {
    throw new AppError(404, "JOB_NOT_FOUND", `Job "${jobId}" not found`);
  }
  if (job.status !== "dead_letter") {
    throw new AppError(409, "JOB_NOT_DEAD_LETTER", "Only dead_letter jobs can be replayed");
  }

  return prisma.embeddingJob.update({
    where: { id: job.id },
    data: {
      status: "pending",
      attempts: 0,
      lastError: null,
      deadLetteredAt: null,
      runAfter: new Date(),
    },
  });
}

export function startPollingWorker(
  handlers: Record<string, JobHandler>,
  intervalMs = 2_000
): { stop: () => void } {
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;

  const tick = async () => {
    if (stopped) return;
    try {
      const res = await processOneJob(handlers);
      if (!stopped && res.processed) {
        setImmediate(tick);
        return;
      }
    } catch (err) {
      console.error("Worker tick error:", err);
    }
    if (!stopped) {
      timer = setTimeout(tick, intervalMs);
    }
  };

  timer = setTimeout(tick, 0);

  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
