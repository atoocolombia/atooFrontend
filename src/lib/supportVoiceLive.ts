import { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthToken } from './authTokenStorage';
import { isCustomerProductionHost, isStagingHost } from './appEnv';
import { getApiBase, normalizeApiBase } from './http';
import {
  fetchGeminiLivePublicConfig,
  type GeminiLivePublicConfig,
} from './supportVoiceLiveApi';

export type SupportVoicePhase = 'off' | 'connecting' | 'listening' | 'speaking' | 'error';

const OUTPUT_SAMPLE_RATE = 24_000;
const INPUT_SAMPLE_RATE = 16_000;
const CONNECT_TIMEOUT_MS = 20_000;

/** Vercel no hace upgrade WebSocket en www.atoo.io; el mic debe ir directo a Railway. */
const PRODUCTION_VOICE_API_BASE = 'https://atoobackend-production.up.railway.app';

/**
 * Base HTTP para el WebSocket de voz (siempre el backend con proxy Live, no el dominio Vercel del front).
 */
export function resolveSupportVoiceApiBase(config: GeminiLivePublicConfig | null): string {
  const fromHealth = config?.apiBaseUrl?.trim();
  if (fromHealth) return normalizeApiBase(fromHealth);
  const envBase = getApiBase();
  if (envBase) return envBase;
  if (typeof window !== 'undefined' && isCustomerProductionHost()) {
    return PRODUCTION_VOICE_API_BASE;
  }
  return '';
}

/** Misma base que REST; en staging.atoo.io evita `wss://staging.atoo.io` (Vercel no reenvía WS). */
export function buildSupportVoiceWebSocketUrl(
  path: string,
  apiBaseOverride?: string,
): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = apiBaseOverride?.trim() ? normalizeApiBase(apiBaseOverride) : getApiBase();
  let wsUrl: string;
  if (base) {
    const url = new URL(base);
    const proto = url.protocol === 'https:' ? 'wss:' : 'ws:';
    wsUrl = `${proto}//${url.host}${normalizedPath}`;
  } else if (typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    wsUrl = `${proto}//${window.location.host}${normalizedPath}`;
  } else {
    wsUrl = `ws://localhost:4000${normalizedPath}`;
  }
  const token = getAuthToken();
  const q = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${wsUrl}${q}`;
}

function downsampleFloat32(input: Float32Array, inputRate: number, outputRate: number): Float32Array {
  if (outputRate >= inputRate) return input;
  const ratio = inputRate / outputRate;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(Math.floor((i + 1) * ratio), input.length);
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    out[i] = count ? sum / count : 0;
  }
  return out;
}

function float32ToPcm16Base64(samples: Float32Array): string {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function pcm16Base64ToFloat32(b64: string): Float32Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const samples = Math.floor(bytes.length / 2);
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

function endedReasonToMessage(reason: string): string {
  switch (reason) {
    case 'upstream_error':
      return 'El proveedor de voz rechazó la sesión. Revisa GEMINI_LIVE_MODEL (en AI Studio usa gemini-3.8-live si 2.5 native audio devuelve 1008).';
    case 'upstream_closed':
    case 'upstream_socket':
      return 'Se perdió la conexión con el servidor de voz. Intenta de nuevo.';
    case 'no_api_key':
    case 'config':
      return 'El backend no tiene configurada la API de voz (GEMINI_API_KEY / Live).';
    case 'idle_timeout':
      return 'La sesión de voz terminó por inactividad.';
    case 'max_duration':
      return 'Se alcanzó el tiempo máximo de la llamada por voz.';
    default:
      return `La llamada de voz terminó (${reason}).`;
  }
}

function describeWebSocketClose(input: {
  code: number;
  reason: string;
  sessionActive: boolean;
  proxyReady: boolean;
  wsUrl: string;
}): string {
  const trimmed = input.reason?.trim();
  if (trimmed) return trimmed;
  if (!getAuthToken()) {
    return 'Falta sesión. Cierra sesión, vuelve a entrar como conductor (USER) e intenta otra vez.';
  }
  if (input.code === 1006 || input.code === 1005) {
    if (!input.proxyReady) {
      return 'El proxy de voz no está activo en el backend que usa este front (GEMINI_LIVE_PROXY_ENABLED).';
    }
    if (
      typeof window !== 'undefined' &&
      isStagingHost() &&
      !getApiBase() &&
      input.wsUrl.includes(window.location.host)
    ) {
      return 'La voz no puede usar el dominio del front (staging.atoo.io). Define VITE_API_URL al backend Railway o despliega backend con PUBLIC_API_BASE_URL.';
    }
    if (import.meta.env.DEV) {
      const base = getApiBase();
      if (!base) {
        return 'Conexión de voz cerrada (1006). En dev local: activa GEMINI_LIVE_* en el backend :4000 o define VITE_API_URL al backend staging en .env.';
      }
      return `Conexión de voz cerrada (1006) hacia ${input.wsUrl}. Comprueba que ese host tenga proxy Live y que tu usuario sea conductor.`;
    }
    return 'La conexión de voz se cerró de forma inesperada. Comprueba red, proxy del backend y que iniciaste sesión como conductor.';
  }
  if (input.code === 1000 && input.sessionActive) {
    return '';
  }
  if (!input.sessionActive) {
    return `No se pudo establecer la llamada de voz (código ${input.code}).`;
  }
  return `La conexión de voz se cerró (código ${input.code}).`;
}

type ServerMessage =
  | { type: 'hello' }
  | { type: 'session'; status: string }
  | { type: 'status'; phase: 'listening' | 'speaking' }
  | { type: 'audio'; data: string }
  | { type: 'navigate'; href: string; label?: string | null }
  | { type: 'error'; message?: string; code?: string }
  | { type: 'ended'; reason?: string; detail?: string };

export function useSupportVoiceLive(input: {
  disabled?: boolean;
  onNavigate?: (href: string) => void;
}) {
  const [config, setConfig] = useState<GeminiLivePublicConfig | null>(null);
  const [phase, setPhase] = useState<SupportVoicePhase>('off');
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextPlayTimeRef = useRef(0);
  const stoppingRef = useRef(false);
  const sessionActiveRef = useRef(false);
  const connectTimeoutRef = useRef<number | null>(null);
  const onNavigateRef = useRef(input.onNavigate);
  onNavigateRef.current = input.onNavigate;

  const voiceReady = Boolean(config?.proxyReady) && !input.disabled;

  useEffect(() => {
    let cancelled = false;
    void fetchGeminiLivePublicConfig().then((cfg) => {
      if (!cancelled) setConfig(cfg);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const clearConnectTimeout = useCallback(() => {
    if (connectTimeoutRef.current != null) {
      window.clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
    }
  }, []);

  const cleanupAudio = useCallback(() => {
    processorRef.current?.disconnect();
    processorRef.current = null;
    captureCtxRef.current?.close().catch(() => undefined);
    captureCtxRef.current = null;
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    playbackCtxRef.current?.close().catch(() => undefined);
    playbackCtxRef.current = null;
    nextPlayTimeRef.current = 0;
  }, []);

  const tearDownSocket = useCallback(() => {
    clearConnectTimeout();
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'stop' }));
        }
      } catch {
        // ignore
      }
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    cleanupAudio();
  }, [cleanupAudio, clearConnectTimeout]);

  const failVoice = useCallback(
    (message: string) => {
      tearDownSocket();
      sessionActiveRef.current = false;
      setError(message);
      setPhase('error');
    },
    [tearDownSocket],
  );

  const stopVoice = useCallback(() => {
    stoppingRef.current = true;
    tearDownSocket();
    sessionActiveRef.current = false;
    setPhase('off');
    stoppingRef.current = false;
  }, [tearDownSocket]);

  const enqueuePlayback = useCallback((b64: string) => {
    if (!playbackCtxRef.current) {
      playbackCtxRef.current = new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE });
    }
    const ctx = playbackCtxRef.current;
    const floats = pcm16Base64ToFloat32(b64);
    const buffer = ctx.createBuffer(1, floats.length, OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(floats, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime, nextPlayTimeRef.current);
    source.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;
  }, []);

  const startMicPipeline = useCallback(async (ws: WebSocket) => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          channelCount: 1,
        },
        video: false,
      });
    } catch {
      throw new Error(
        'No pudimos usar el micrófono. Revisa permisos del navegador o usa el chat escrito.',
      );
    }
    mediaStreamRef.current = stream;
    const ctx = new AudioContext();
    captureCtxRef.current = ctx;
    await ctx.resume();
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    processorRef.current = processor;
    const inputRate = ctx.sampleRate;
    processor.onaudioprocess = (event) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const channel = event.inputBuffer.getChannelData(0);
      const down = downsampleFloat32(channel, inputRate, INPUT_SAMPLE_RATE);
      const payload = float32ToPcm16Base64(down);
      if (!payload) return;
      ws.send(JSON.stringify({ type: 'audio', data: payload }));
    };
    source.connect(processor);
    processor.connect(ctx.destination);
  }, []);

  const startVoice = useCallback(() => {
    if (!voiceReady) return;
    if (phase === 'connecting' || phase === 'listening' || phase === 'speaking') {
      return;
    }

    setError(null);
    sessionActiveRef.current = false;
    stoppingRef.current = false;
    tearDownSocket();

    setPhase('connecting');
    const path = config?.voiceWebSocketPath ?? '/api/v1/support/voice/live';
    const voiceApiBase = resolveSupportVoiceApiBase(config);
    const url = buildSupportVoiceWebSocketUrl(path, voiceApiBase);
    if (import.meta.env.DEV) {
      console.info('[support-voice] WebSocket →', url.replace(/token=[^&]+/, 'token=…'));
    }

    const ws = new WebSocket(url);
    wsRef.current = ws;
    const proxyReady = Boolean(config?.proxyReady);
    let failureReported = false;
    const reportFailure = (message: string) => {
      if (failureReported || stoppingRef.current) return;
      failureReported = true;
      failVoice(message);
    };

    connectTimeoutRef.current = window.setTimeout(() => {
      if (!sessionActiveRef.current && wsRef.current === ws) {
        reportFailure(
          'La conexión de voz tardó demasiado. Comprueba el backend (proxy Live y Gemini) o tu sesión.',
        );
      }
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'start' }));
    };

    ws.onmessage = (ev) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      if (msg.type === 'hello') {
        return;
      }
      if (msg.type === 'session' && msg.status === 'active') {
        clearConnectTimeout();
        sessionActiveRef.current = true;
        void startMicPipeline(ws).catch((err) => {
          const text = err instanceof Error ? err.message : String(err);
          failVoice(text);
        });
      }
      if (msg.type === 'status' && (msg.phase === 'listening' || msg.phase === 'speaking')) {
        setPhase(msg.phase);
      }
      if (msg.type === 'audio' && msg.data) {
        setPhase('speaking');
        enqueuePlayback(msg.data);
      }
      if (msg.type === 'navigate' && msg.href) {
        onNavigateRef.current?.(msg.href);
      }
      if (msg.type === 'error') {
        reportFailure(msg.message ?? 'Error en la llamada de voz.');
      }
      if (msg.type === 'ended' && !stoppingRef.current) {
        const reason = msg.reason ?? 'unknown';
        if (reason === 'client_stop' || reason === 'client_closed') {
          sessionActiveRef.current = false;
          tearDownSocket();
          setPhase('off');
        } else {
          const detail = msg.detail?.trim();
          const base = endedReasonToMessage(reason);
          reportFailure(detail && !base.includes(detail) ? `${base} ${detail}` : base);
        }
      }
    };

    ws.onerror = () => {
      reportFailure(
        proxyReady
          ? 'Error de red con el servidor de voz. Revisa la consola del navegador (WebSocket).'
          : 'El asistente por voz no está disponible en este entorno.',
      );
    };

    ws.onclose = (ev) => {
      clearConnectTimeout();
      if (stoppingRef.current || failureReported) {
        return;
      }
      const msg = describeWebSocketClose({
        code: ev.code,
        reason: ev.reason,
        sessionActive: sessionActiveRef.current,
        proxyReady,
        wsUrl: url,
      });
      sessionActiveRef.current = false;
      wsRef.current = null;
      cleanupAudio();
      if (msg) {
        setError(msg);
        setPhase('error');
      } else {
        setPhase('off');
      }
    };
  }, [
    voiceReady,
    phase,
    config,
    startMicPipeline,
    enqueuePlayback,
    tearDownSocket,
    failVoice,
    cleanupAudio,
    clearConnectTimeout,
  ]);

  useEffect(() => {
    return () => {
      stoppingRef.current = true;
      tearDownSocket();
      sessionActiveRef.current = false;
    };
  }, [tearDownSocket]);

  const isActive = phase === 'connecting' || phase === 'listening' || phase === 'speaking';
  const voiceErrorVisible = Boolean(error) && (phase === 'error' || !isActive);

  return {
    voiceReady,
    voiceConfig: config,
    phase,
    isActive,
    error,
    voiceErrorVisible,
    startVoice,
    stopVoice,
    clearVoiceError: () => {
      setError(null);
      if (phase === 'error') setPhase('off');
    },
  };
}