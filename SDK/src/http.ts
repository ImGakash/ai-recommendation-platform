import type { ApiResponse, SDKConfig } from "@ai-platform/shared";
import { SDKError } from "./errors";

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RETRIES = 2;

export interface HttpClient {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  setUserToken(token: string | undefined): void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function backoffWithJitter(attempt: number): number {
  const base = 100 * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * 100);
  return base + jitter;
}

export function createHttpClient(config: SDKConfig): HttpClient {
  const endpoint = config.endpoint.replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;
  let currentToken = config.userToken;

  async function request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const headers: Record<string, string> = {
          "x-api-key": config.apiKey,
        };
        if (currentToken) {
          headers["Authorization"] = `Bearer ${currentToken}`;
        }
        if (method === "POST") {
          headers["Content-Type"] = "application/json";
        }

        const response = await fetch(`${endpoint}${path}`, {
          method,
          headers,
          body: method === "POST" ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });

        let payload: ApiResponse<T> | null = null;
        try {
          payload = (await response.json()) as ApiResponse<T>;
        } catch {
          payload = null;
        }

        if (!response.ok || !payload || !payload.success) {
          const errBody = payload && !payload.success ? payload.error : undefined;
          const sdkErr = new SDKError({
            code: errBody?.code ?? `HTTP_${response.status}`,
            status: response.status,
            requestId: errBody?.requestId ?? response.headers.get("x-request-id") ?? "unknown",
            message: errBody?.message ?? `Request failed with status ${response.status}`,
          });

          // Never retry 4xx client errors
          if (response.status >= 400 && response.status < 500) {
            throw sdkErr;
          }

          lastError = sdkErr;
          if (attempt < maxRetries) {
            await sleep(backoffWithJitter(attempt));
            continue;
          }
          throw sdkErr;
        }

        return payload.data;
      } catch (err) {
        if (err instanceof SDKError && err.status >= 400 && err.status < 500) {
          throw err;
        }

        const wrapped =
          err instanceof SDKError
            ? err
            : new SDKError({
                code: err instanceof Error && err.name === "AbortError" ? "TIMEOUT" : "NETWORK_ERROR",
                status: 0,
                requestId: "unknown",
                message: err instanceof Error ? err.message : "Network request failed",
              });

        lastError = wrapped;
        if (attempt < maxRetries) {
          await sleep(backoffWithJitter(attempt));
          continue;
        }
        throw wrapped;
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastError;
  }

  return {
    get: <T>(path: string) => request<T>("GET", path),
    post: <T>(path: string, body: unknown) => request<T>("POST", path, body),
    setUserToken: (token: string | undefined) => {
      currentToken = token;
    },
  };
}
