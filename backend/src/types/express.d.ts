declare global {
  namespace Express {
    interface Request {
      tenantId?: string;
      keyType?: "secret" | "publishable";
      tokenUserId?: string;
      requestId?: string;
    }
  }
}

export {};
