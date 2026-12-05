export class SDKError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId: string;

  constructor(params: {
    code: string;
    status: number;
    requestId: string;
    message: string;
  }) {
    super(params.message);
    this.name = "SDKError";
    this.code = params.code;
    this.status = params.status;
    this.requestId = params.requestId;
  }
}
