import { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthToken } from './authTokenStorage';
import { getApiBase } from './http';
import {
  fetchGeminiLivePublicConfig,
  type GeminiLivePublicConfig,
} from './supportVoiceLiveApi';

export type SupportVoicePhase = 'off' | 'connecting' | 'listening' | 'speaking' | 'error';

const OUTPUT_SAMPLE_RATE = 24_000;
const INPUT_SAMPLE_RATE = 16_000;

function buildVoiceWebSocketUrl(path: string): string {
  const base = getApiBase();
  let host: string;
  let proto: string;
  if (base) {
    const url = new URL(base);
    host = url.host;
    proto = url.protocol === 'https:' ? 'wss:' : 'ws:';
  } else if (typeof window !== 'undefined') {
    host = window.location.host;
    proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  } else {
    host = 'localhost:4000';
    proto = 'ws:';
  }
  const token = getAuthToken();
  const q = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${proto}//${host}${path}${q}`;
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

type ServerMessage =
  | { type: 'hello' }
  | { type: 'session'; status: string }
  | { type: 'status'; phase: 'listening' | 'speaking' }
  | { type: 'audio'; data: string }
  | { type: 'navigate'; href: string; label?: string | null }
  | { type: 'error'; message?: string; code?: string }
  | { type: 'ended'; reason?: string };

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

  const stopVoice = useCallback(() => {
    stoppingRef.current = true;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'stop' }));
      } catch {
        // ignore
      }
    }
    wsRef.current?.close();
    wsRef.current = null;
    cleanupAudio();
    setPhase('off');
    stoppingRef.current = false;
  }, [cleanupAudio]);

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

  const startVoice = useCallback(async () => {
    if (!voiceReady || phase === 'connecting' || phase === 'listening' || phase === 'speaking') {
      return;
    }
    setError(null);
    setPhase('connecting');
    const path = config?.voiceWebSocketPath ?? '/api/v1/support/voice/live';
    const url = buildVoiceWebSocketUrl(path);
    const ws = new WebSocket(url);
    wsRef.current = ws;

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
      if (msg.type === 'session' && msg.status === 'active') {
        void startMicPipeline(ws).catch((err) => {
          const text = err instanceof Error ? err.message : String(err);
          setError(text);
          setPhase('error');
          stopVoice();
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
        input.onNavigate?.(msg.href);
      }
      if (msg.type === 'error') {
        setError(msg.message ?? 'Error en la llamada de voz.');
        setPhase('error');
        stopVoice();
      }
      if (msg.type === 'ended' && !stoppingRef.current) {
        setPhase('off');
        cleanupAudio();
        wsRef.current = null;
      }
    };

    ws.onerror = () => {
      setError(
        config?.proxyReady
          ? 'No se pudo conectar al servidor de voz. ¿Está activo GEMINI_LIVE_PROXY_ENABLED?'
          : 'El asistente por voz no está disponible en este entorno.',
      );
      setPhase('error');
      stopVoice();
    };

    ws.onclose = () => {
      if (!stoppingRef.current && phase !== 'error') {
        setPhase('off');
      }
      cleanupAudio();
      wsRef.current = null;
    };
  }, [
    voiceReady,
    phase,
    config,
    startMicPipeline,
    enqueuePlayback,
    stopVoice,
    cleanupAudio,
    input.onNavigate,
  ]);

  useEffect(() => {
    return () => {
      stopVoice();
    };
  }, [stopVoice]);

  const isActive = phase === 'connecting' || phase === 'listening' || phase === 'speaking';

  return {
    voiceReady,
    voiceConfig: config,
    phase,
    isActive,
    error,
    startVoice,
    stopVoice,
    clearVoiceError: () => setError(null),
  };
}