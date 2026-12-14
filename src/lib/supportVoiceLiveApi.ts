import { apiFetch } from './http';

export type GeminiLivePublicConfig = {
  featureEnabled: boolean;
  proxyEnabled: boolean;
  ready: boolean;
  proxyReady: boolean;
  voiceWebSocketPath: string;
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