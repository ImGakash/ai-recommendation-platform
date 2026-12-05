import type {
  AsyncJobAccepted,
  EventInput,
  EventRecord,
  JobStatusRecord,
  RecommendationContextOptions,
  RecommendationResult,
  SDKConfig,
  SDKTrackEventInput,
} from "@ai-platform/shared";
import { SDKError } from "./errors";
import { createHttpClient, type HttpClient } from "./http";

export { SDKError };
export type {
  AsyncJobAccepted,
  JobStatusRecord,
  SDKConfig,
  SDKTrackEventInput,
  EventRecord,
  RecommendationContextOptions,
  RecommendationResult,
} from "@ai-platform/shared";

const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

export class AIRecommendationSDK {
  private config: SDKConfig | null = null;
  private userId: string | null = null;
  private anonymousId: string | null = null;
  private http: HttpClient | null = null;
  private sessionId: string | null = null;
  private lastActivityAt = 0;
  private consentGranted = true;
  private queue: EventInput[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  init(config: SDKConfig): void {
    if (!config.apiKey || !config.apiKey.trim()) {
      throw new Error("apiKey is required");
    }
    if (!config.endpoint || !config.endpoint.trim()) {
      throw new Error("endpoint is required");
    }
    this.config = { ...config };
    this.consentGranted = config.consentGranted ?? true;
    this.http = createHttpClient(this.config);
  }

  setUserToken(token: string): void {
    const http = this.requireHttp();
    http.setUserToken(token);
  }

  setConsent(granted: boolean): void {
    this.consentGranted = granted;
    if (!granted) {
      this.queue = [];
      if (this.flushTimer) {
        clearTimeout(this.flushTimer);
        this.flushTimer = null;
      }
    }
  }

  getAnonymousId(): string {
    if (!this.anonymousId) {
      this.anonymousId = `anon_${globalThis.crypto.randomUUID()}`;
    }
    return this.anonymousId;
  }

  identifyUser(userId: string): void {
    if (!userId || !userId.trim()) {
      throw new Error("userId is required");
    }
    const trimmed = userId.trim();
    if (this.userId !== trimmed) {
      this.sessionId = null;
      this.lastActivityAt = 0;
    }
    this.userId = trimmed;
  }

  async alias(userId: string): Promise<{ mergedEvents: number; mergedProfiles: number }> {
    const http = this.requireHttp();
    const previousId = this.userId ?? this.getAnonymousId();
    this.identifyUser(userId);
    return http.post<{ mergedEvents: number; mergedProfiles: number }>("/identity/alias", {
      previousId,
      userId: this.userId,
    });
  }

  getSessionId(): string {
    const now = Date.now();
    let id = this.sessionId;
    if (!id || now - this.lastActivityAt > SESSION_IDLE_TIMEOUT_MS) {
      id = globalThis.crypto.randomUUID();
      this.sessionId = id;
    }
    this.lastActivityAt = now;
    return id;
  }

  resetSession(): string {
    const id = globalThis.crypto.randomUUID();
    this.sessionId = id;
    this.lastActivityAt = Date.now();
    return id;
  }

  async trackEvent(event: SDKTrackEventInput): Promise<EventRecord> {
    const http = this.requireHttp();
    if (!this.consentGranted) {
      throw new SDKError({
        code: "CONSENT_REQUIRED",
        status: 0,
        requestId: "client",
        message: "Tracking blocked: user consent not granted",
      });
    }
    const userId = this.userId ?? this.getAnonymousId();
    const sessionId = event.sessionId ?? this.getSessionId();

    return http.post<EventRecord>("/events", {
      ...event,
      sessionId,
      userId,
    });
  }

  enqueueEvent(event: SDKTrackEventInput): void {
    const config = this.requireConfig();
    if (!this.consentGranted) return;

    const userId = this.userId ?? this.getAnonymousId();
    const sessionId = event.sessionId ?? this.getSessionId();
    this.queue.push({
      ...event,
      sessionId,
      userId,
    });

    const batchSize = config.batchSize ?? 10;
    if (this.queue.length >= batchSize) {
      void this.flush();
      return;
    }

    if (!this.flushTimer) {
      const intervalMs = config.flushIntervalMs ?? 2000;
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, intervalMs);
    }
  }

  async flush(): Promise<{ count: number }> {
    const http = this.requireHttp();
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.queue.length === 0) return { count: 0 };

    const batch = this.queue.splice(0, 200);
    const res = await http.post<{ count: number }>("/events/batch", {
      events: batch,
    });
    return { count: res.count };
  }

  flushOnUnload(): boolean {
    if (this.queue.length === 0 || !this.config) return false;
    const nav = (globalThis as { navigator?: { sendBeacon?: (u: string, d: Blob) => boolean } })
      .navigator;
    if (!nav || typeof nav.sendBeacon !== "function") return false;

    const endpoint = this.config.endpoint.replace(/\/+$/, "");
    const batch = this.queue.splice(0, 200);
    const blob = new Blob([JSON.stringify({ events: batch })], {
      type: "application/json",
    });
    return nav.sendBeacon(`${endpoint}/events/batch`, blob);
  }

  async trackPageView(url: string, category = "page", title?: string): Promise<EventRecord> {
    return this.trackEvent({
      eventType: "view",
      entityId: url,
      category,
      metadata: { url, ...(title ? { title } : {}) },
    });
  }

  async getRecommendations(
    options?: number | RecommendationContextOptions
  ): Promise<RecommendationResult> {
    const http = this.requireHttp();
    const userId = this.requireUser();

    const limit = typeof options === "number" ? options : options?.limit;
    const surface = typeof options === "object" ? options?.surface : undefined;
    const currentEntityId =
      typeof options === "object" ? options?.currentEntityId : undefined;
    const sessionId =
      typeof options === "object" && options?.sessionId !== undefined
        ? options.sessionId
        : this.getSessionId();

    return http.post<RecommendationResult>("/recommendations", {
      userId,
      sessionId,
      ...(surface !== undefined ? { surface } : {}),
      ...(currentEntityId !== undefined ? { currentEntityId } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
  }

  async trackImage(params: {
    dataBase64: string;
    entityId?: string;
    category?: string;
    consentAccepted: true;
  }): Promise<AsyncJobAccepted> {
    const http = this.requireHttp();
    const userId = this.requireUser();
    const sessionId = this.getSessionId();

    return http.post<AsyncJobAccepted>("/inputs/image", {
      ...params,
      action: "track",
      userId,
      sessionId,
    });
  }

  async searchByImage(params: {
    dataBase64: string;
    consentAccepted: true;
    limit?: number;
  }): Promise<AsyncJobAccepted> {
    const http = this.requireHttp();
    const sessionId = this.userId ? this.getSessionId() : undefined;

    return http.post<AsyncJobAccepted>("/inputs/image", {
      ...params,
      action: "search",
      ...(this.userId ? { userId: this.userId } : {}),
      ...(sessionId ? { sessionId } : {}),
    });
  }

  async trackVoice(params: {
    dataBase64: string;
    durationSeconds?: number;
    consentAccepted: true;
  }): Promise<AsyncJobAccepted> {
    const http = this.requireHttp();
    const userId = this.requireUser();
    const sessionId = this.getSessionId();

    return http.post<AsyncJobAccepted>("/inputs/voice", {
      ...params,
      action: "track",
      userId,
      sessionId,
    });
  }

  async searchByVoice(params: {
    dataBase64: string;
    durationSeconds?: number;
    consentAccepted: true;
    limit?: number;
  }): Promise<AsyncJobAccepted> {
    const http = this.requireHttp();
    const sessionId = this.userId ? this.getSessionId() : undefined;

    return http.post<AsyncJobAccepted>("/inputs/voice", {
      ...params,
      action: "search",
      ...(this.userId ? { userId: this.userId } : {}),
      ...(sessionId ? { sessionId } : {}),
    });
  }

  async getJobStatus(jobId: string): Promise<JobStatusRecord> {
    const http = this.requireHttp();
    return http.get<JobStatusRecord>(`/jobs/${encodeURIComponent(jobId)}`);
  }

  private requireConfig(): SDKConfig {
    if (!this.config) {
      throw new Error("SDK not initialized.");
    }
    return this.config;
  }

  private requireHttp(): HttpClient {
    if (!this.http || !this.config) {
      throw new Error("SDK not initialized.");
    }
    return this.http;
  }

  private requireUser(): string {
    if (!this.userId) {
      throw new Error("No user identified.");
    }
    return this.userId;
  }
}
