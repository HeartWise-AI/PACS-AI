import { parseBooleanFeatureFlag } from '../studyProcessing/featureFlags';

/**
 * Chat questions sent as turns and followed on a WebSocket. Off unless the deployed
 * app-config.js sets `chat: { streaming: true }`; read on each question, no rebuild needed.
 */
export function chatStreamingEnabled(): boolean {
  const config = (typeof window === 'undefined' ? undefined : (window as any).config) as
    | { chat?: { streaming?: boolean | string } }
    | undefined;
  return parseBooleanFeatureFlag(config?.chat?.streaming, false);
}

/** The event socket of a thread, on the same host and path as the API. */
export function chatStreamURL(threadId: string): string {
  const base = (process.env.APP_PUBLIC_API_URL ?? '').replace(/\/$/, '');
  const url = new URL(
    `${base}/v1/orchestrator/threads/${encodeURIComponent(threadId)}/stream`,
    window.location.href
  );
  url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
  return url.href;
}
