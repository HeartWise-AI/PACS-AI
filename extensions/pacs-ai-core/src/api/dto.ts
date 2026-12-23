export interface APIResponse<T> {
  readonly success: boolean;
  readonly message: string;
  readonly errorCode?: string;
  readonly data: T;
}

// A direct prediction's answer also names the run api-pacs logged it under in
// the AI usage log (MedLog), so a vote on the shown report can name it.
export interface PredictAPIResponse<T> extends APIResponse<T> {
  readonly medlogRunId?: string;
}

export interface ErrorAPIResponse {
  readonly success: boolean;
  readonly message: string;
  readonly errorCode?: string;
}

export interface GetAPIInfoResponse {
  readonly version: string;
}

export enum Error {
  ACCOUNT_SUSPENDED = 'ACCOUNT_SUSPENDED',
  CLOUDFLARE_API_ERROR = 'CLOUDFLARE_API_ERROR',
  DUPLICATE_RECORD = 'DUPLICATE_RECORD',
  FIREBASE_AUTH_ERROR = 'FIREBASE_AUTH_ERROR',
  FIREBASE_AUTH_EMAIL_NOT_VERIFIED = 'FIREBASE_AUTH_EMAIL_NOT_VERIFIED',
  INVALID_PAYLOAD = 'INVALID_PAYLOAD',
  INVALID_REQUEST_PAYLOAD = 'INVALID_REQUEST_PAYLOAD',
  LOGIN_CHALLENGE_REQUIRED = 'LOGIN_CHALLENGE_REQUIRED',
  LOGIN_PROTECTION_UNAVAILABLE = 'LOGIN_PROTECTION_UNAVAILABLE',
  LOGIN_RATE_LIMITED = 'LOGIN_RATE_LIMITED',
  MISSING_RECORD = 'MISSING_RECORD',
  POLICY_ACCEPTANCE_REQUIRED = 'POLICY_ACCEPTANCE_REQUIRED',
  POLICY_CONFIGURATION_UNAVAILABLE = 'POLICY_CONFIGURATION_UNAVAILABLE',
  POLICY_VERSION_STALE = 'POLICY_VERSION_STALE',
  REGISTRATION_RATE_LIMITED = 'REGISTRATION_RATE_LIMITED',
  REQUEST_BODY_TOO_LARGE = 'REQUEST_BODY_TOO_LARGE',
  ROLE_IN_USE = 'ROLE_IN_USE',
  REQUEST_INPUT_LIMIT_EXCEEDED = 'REQUEST_INPUT_LIMIT_EXCEEDED',
  TURNSTILE_INVALID = 'TURNSTILE_INVALID',
  UNAUTHORIZED_ACCESS = 'UNAUTHORIZED_ACCESS',
}

export enum Languages {
  EN = 'English',
  FR = 'French',
  ES = 'Spanish',
  DE = 'German',
  AR = 'Arabic',
}
