import { apiFetch } from './http';

export type GeminiLivePublicConfig = {
  featureEnabled: boolean;
  proxyEnabled: boolean;
  ready: boolean;
  proxyReady: boolean;
  voiceWebSocketPath: string;
  /** Host del API (Railway); el WebSocket de voz debe usar esta base si existe. */
  apiBaseUrl?: string | null;
  maxSessionMs: number;
  idleMs: number;
  primaryModel: string | null;
  audio: {
    inputMimeType: string;
    outputSampleRateHz: number;
  };
  hint?: string;
};

export async function fetchGeminiLivePublicConfig(): Promise<GeminiLivePublicConfig | null> {
  try {
    const res = await apiFetch('/api/v1/health/ai/live');
    if (!res.ok) return null;
    return (await res.json()) as GeminiLivePublicConfig;
  } catch {
    return null;
  }
}