import {
  AlertTriangle,
  Bot,
  Car,
  CreditCard,
  FileText,
  ImagePlus,
  Loader2,
  MessageCircle,
  Mic,
  Send,
  Shield,
  UserRound,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useTheme } from '../../contexts/ThemeContext';
import { useBodyScrollLock } from '../../../lib/useBodyScrollLock';
import { buildWhatsAppSupportUrl } from '../../../lib/whatsappSupport';
import { fetchVehicleInspectionPlan } from '../../../lib/inspectionsApi';
import {
  askSupportChat,
  askSupportChatWithMedia,
  fetchSupportChatSession,
  isHumanSupportChatStatus,
  requestSupportHumanChat,
  fetchSupportTopics,
  setSupportChatTopic,
  SUPPORT_TOPICS_FALLBACK,
  type SupportChatAttachmentDto,
  type SupportChatMessageDto,
  type SupportChatSessionDto,
  type SupportTopic,
} from '../../../lib/supportChatApi';
import { SupportChatMarkdown } from '../../../lib/supportChatMarkdown';
import { SupportChatAttachment } from '../../../lib/SupportChatAttachment';
import type { SupportChatAction } from '../../../lib/supportAssistantNav';
import { mergeSupportChatActions, parseSupportChatActions } from '../../../lib/supportChatActions';
import {
  EMERGENCY_SITUATIONS,
  EMERGENCY_TOPIC_ID,
  fetchSupportEmergencyInfo,
  formatEmergencySafetyMessage,
  reportSupportEmergency,
  type EmergencyInfo,
} from '../../../lib/supportEmergencyApi';

interface ChatMessage {
  role: 'bot' | 'user' | 'agent';
  text: string;
  attachment?: SupportChatAttachmentDto | null;
  actions?: SupportChatAction[];
}

type DashboardSupportChatProps = {
  userId?: string;
  /** Abre el panel al cargar (p. ej. desde notificación push). */
  openOnMount?: boolean;
};

function mapServerMessages(messages: SupportChatMessageDto[]): ChatMessage[] {
  return messages.map((m) => {
    if (m.role === 'bot') {
      const parsed = parseSupportChatActions(m.text);
      return {
        role: m.role,
        text: parsed.text,
        attachment: m.attachment ?? null,
        actions: parsed.actions.length ? parsed.actions : undefined,
      };
    }
    return {
      role: m.role,
      text: m.text,
      attachment: m.attachment ?? null,
    };
  });
}

const ASSISTANT_BAR_INSET = 'calc(4.25rem + env(safe-area-inset-bottom, 0px))';

const TOPIC_ICON: Record<number, LucideIcon> = {
  1: Car,
  2: FileText,
  3: CreditCard,
  4: Shield,
  5: AlertTriangle,
};

function topicAccentClass(topicId: number, theme: 'light' | 'dark'): string {
  if (topicId === EMERGENCY_TOPIC_ID) {
    return theme === 'dark'
      ? 'border-red-500/40 bg-red-500/10 hover:bg-red-500/15'
      : 'border-red-200 bg-red-50 hover:bg-red-100/80';
  }
  return theme === 'dark'
    ? 'border-gray-600/80 bg-gray-800/60 hover:border-[#1A1FE8]/50 hover:bg-gray-800'
    : 'border-gray-200 bg-white hover:border-[#1A1FE8]/35 hover:shadow-md shadow-sm';
}

export function DriverSupportAssistant({ userId, openOnMount }: DashboardSupportChatProps) {
  const { theme } = useTheme();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [expanded, setExpanded] = useState(false);
  const [topics, setTopics] = useState<SupportTopic[]>(SUPPORT_TOPICS_FALLBACK);
  const [vehicleLabel, setVehicleLabel] = useState<string | null>(null);
  const [topic, setTopic] = useState<number | null>(null);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [chatStatus, setChatStatus] = useState<SupportChatSessionDto['status'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showTopicPicker, setShowTopicPicker] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [emergencyPhase, setEmergencyPhase] = useState<'menu' | 'report' | 'chat'>('chat');
  const [emergencyInfo, setEmergencyInfo] = useState<EmergencyInfo | null>(null);
  const [emergencyReported, setEmergencyReported] = useState(false);
  const [reportSituation, setReportSituation] = useState<string>('accidente');
  const [reportLocation, setReportLocation] = useState('');
  const [reportDescription, setReportDescription] = useState('');
  const [reportSafe, setReportSafe] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const choosingTopicRef = useRef(false);
  /** Evita que el polling sobrescriba tema, menú y mensajes mientras el usuario elige tema. */
  const blockSessionTopicSyncRef = useRef(false);

  const scrollToTopicPicker = useCallback(() => {
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    });
  }, []);

  const applySession = useCallback((session: SupportChatSessionDto | null, options?: { full?: boolean }) => {
    if (!session) return;
    const full = options?.full ?? !blockSessionTopicSyncRef.current;
    setSessionId(session.id);
    setChatStatus(session.status);
    setEmergencyReported(Boolean(session.emergencyReported));
    if (!full) return;
    if (session.topic === EMERGENCY_TOPIC_ID) {
      setEmergencyPhase(
        session.emergencyReported || session.messages.length > 1 ? 'chat' : 'menu',
      );
    }
    if (!choosingTopicRef.current) {
      if (session.topic) {
        setTopic(session.topic);
        setShowTopicPicker(false);
      } else {
        setTopic(null);
        setShowTopicPicker(true);
      }
    }
    setMessages(mapServerMessages(session.messages));
  }, []);

  const refreshSession = useCallback(async () => {
    const session = await fetchSupportChatSession();
    if (session) {
      applySession(session);
    } else if (!choosingTopicRef.current && !blockSessionTopicSyncRef.current) {
      setTopic(null);
      setShowTopicPicker(true);
    }
    return session;
  }, [applySession]);

  useEffect(() => {
    if (openOnMount) setExpanded(true);
  }, [openOnMount]);

  useEffect(() => {
    const flag = searchParams.get('openSupportChat');
    if (flag !== '1' && flag !== 'true') return;
    setExpanded(true);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('openSupportChat');
        return next;
      },
      { replace: true },
    );
  }, [searchParams, setSearchParams]);

  useBodyScrollLock(expanded);

  useEffect(() => {
    const value = expanded ? '0px' : ASSISTANT_BAR_INSET;
    document.documentElement.style.setProperty('--atoo-assistant-inset', value);
    if (expanded) {
      document.documentElement.setAttribute('data-atoo-assistant-expanded', 'true');
    } else {
      document.documentElement.removeAttribute('data-atoo-assistant-expanded');
    }
    return () => {
      document.documentElement.style.removeProperty('--atoo-assistant-inset');
      document.documentElement.removeAttribute('data-atoo-assistant-expanded');
    };
  }, [expanded]);

  useEffect(() => {
    if (!userId) return;
    void refreshSession().catch(() => undefined);
  }, [userId, refreshSession]);

  useEffect(() => {
    if (!expanded) return;
    setError(null);
    void fetchSupportTopics()
      .then(setTopics)
      .catch(() => {
        /* Menú local ya visible */
      });
    void refreshSession().catch(() => {
      /* Sin sesión previa */
    });
    if (!userId) {
      setVehicleLabel(null);
      return;
    }
    void fetchVehicleInspectionPlan(userId)
      .then((plan) => setVehicleLabel(plan?.vehicleName ?? null))
      .catch(() => setVehicleLabel(null));
    void fetchSupportEmergencyInfo()
      .then(setEmergencyInfo)
      .catch(() => setEmergencyInfo(null));
  }, [expanded, userId, refreshSession]);

  useEffect(() => {
    if (!isHumanSupportChatStatus(chatStatus ?? undefined)) return;
    const id = window.setInterval(() => {
      void refreshSession().catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(id);
  }, [chatStatus, refreshSession]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, loading]);

  const openTopicPicker = () => {
    blockSessionTopicSyncRef.current = true;
    choosingTopicRef.current = true;
    setTopic(null);
    setShowTopicPicker(true);
    setQuestion('');
    setError(null);
    scrollToTopicPicker();
  };

  const vehicleHint = (id: number): string | null => {
    if (id !== 1 && id !== 5) return null;
    if (vehicleLabel) {
      return `Usaré la información de tu ${vehicleLabel} según tus datos en atoo.`;
    }
    return 'Si tu vehículo ya está entregado, usamos esos datos al responder; si no, puede que debamos ayudarte por WhatsApp.';
  };

  const startTopic = (id: number) => {
    blockSessionTopicSyncRef.current = true;
    choosingTopicRef.current = false;
    setShowTopicPicker(false);
    setTopic(id);
    setError(null);
    const t = topics.find((x) => x.id === id);
    if (id === EMERGENCY_TOPIC_ID) {
      setEmergencyPhase('menu');
      setMessages((prev) => [
        ...prev,
        {
          role: 'bot',
          text: [
            `🆘 ${t?.label ?? 'Emergencia'}`,
            '',
            '**Primero:** protege tu vida y la de quienes estén contigo. Si hay peligro inmediato, llama al **123**.',
            '',
            'Elige una opción del menú de emergencia abajo.',
          ].join('\n'),
        },
      ]);
    } else {
      setEmergencyPhase('chat');
      const lines = [`Elegiste: ${t?.emoji ?? ''} ${t?.label ?? id}.`];
      const hint = vehicleHint(id);
      if (hint) lines.push(hint);
      lines.push('Escribe tu pregunta.');
      setMessages((prev) => [...prev, { role: 'bot', text: lines.join('\n\n') }]);
    }
    void setSupportChatTopic({ topic: id, sessionId: sessionId ?? undefined })
      .then((session) => {
        setSessionId(session.id);
      })
      .catch(() => {
        /* El tema se enviará con el primer mensaje */
      });
  };

  const showEmergencySafetyGuide = () => {
    const info = emergencyInfo;
    const text = info
      ? formatEmergencySafetyMessage(info)
      : 'Llama al **123** (emergencias). Tu seguridad es lo primero.';
    setEmergencyPhase('chat');
    setMessages((prev) => [...prev, { role: 'bot', text }]);
  };

  const startEmergencyReportForm = () => {
    setEmergencyPhase('report');
    setReportLocation('');
    setReportDescription('');
    setReportSafe(true);
    setMessages((prev) => [
      ...prev,
      {
        role: 'bot',
        text: 'Completa el reporte para avisar a atoo. **Si hay heridos o riesgo grave, llama primero al 123 o 125.**',
      },
    ]);
  };

  const startEmergencyAiChat = () => {
    setEmergencyPhase('chat');
    setMessages((prev) => [
      ...prev,
      {
        role: 'bot',
        text: 'Puedes preguntar a la IA sobre el manual de emergencia o enviar foto/video. Si necesitas trámite con la empresa, usa «Reportar accidente».',
      },
    ]);
  };

  const submitEmergencyReport = async () => {
    if (loading || topic !== EMERGENCY_TOPIC_ID) return;
    setLoading(true);
    setError(null);
    try {
      const session = await reportSupportEmergency({
        sessionId: sessionId ?? undefined,
        situation: reportSituation,
        location: reportLocation.trim(),
        description: reportDescription.trim(),
        clientSafe: reportSafe,
      });
      blockSessionTopicSyncRef.current = false;
      applySession(session, { full: true });
      setEmergencyPhase('chat');
      setEmergencyReported(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar el reporte');
    } finally {
      setLoading(false);
    }
  };

  const humanMode = isHumanSupportChatStatus(chatStatus ?? undefined);
  const emergencyQueueMode = emergencyReported && chatStatus === 'human_requested';
  const hasText = question.trim().length >= 3;
  const hasMedia = pendingFile !== null;
  const canAsk = topic !== null && (hasText || hasMedia) && !loading;

  useEffect(() => {
    if (!pendingFile) {
      setPendingPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(pendingFile);
    setPendingPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingFile]);

  const clearPendingFile = () => {
    setPendingFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const onPickFile = (file: File | null) => {
    if (!file) return;
    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');
    if (!isImage && !isVideo) {
      setError('Solo puedes subir fotos o videos.');
      return;
    }
    const maxBytes = isVideo ? 40 * 1024 * 1024 : 12 * 1024 * 1024;
    if (file.size > maxBytes) {
      setError(isVideo ? 'El video supera 40 MB.' : 'La foto supera 12 MB.');
      return;
    }
    setError(null);
    setPendingFile(file);
  };

  const handleSend = async () => {
    if (!canAsk || topic === null) return;
    const q = question.trim();
    const file = pendingFile;
    setQuestion('');
    clearPendingFile();
    setError(null);
    setMessages((prev) => [
      ...prev,
      {
        role: 'user',
        text: q || (file?.type.startsWith('video/') ? '(Video adjunto)' : '(Foto adjunta)'),
      },
    ]);
    setLoading(true);
    try {
      const result = file
        ? await askSupportChatWithMedia({
            topic,
            question: q,
            sessionId: sessionId ?? undefined,
            file,
          })
        : await askSupportChat({ topic, question: q, sessionId: sessionId ?? undefined });
      if (result.session) {
        blockSessionTopicSyncRef.current = false;
        applySession(result.session, { full: true });
      } else {
        if (result.sessionId) setSessionId(result.sessionId);
        if (result.status) setChatStatus(result.status);
        const merged = mergeSupportChatActions(result.answer, result.actions);
        setMessages((prev) => [
          ...prev,
          { role: 'bot', text: merged.text, actions: merged.actions.length ? merged.actions : undefined },
        ]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al consultar la IA';
      setError(msg);
      setMessages((prev) => [...prev, { role: 'bot', text: msg }]);
    } finally {
      setLoading(false);
    }
  };

  const handleRequestHuman = async () => {
    if (loading) return;
    setError(null);
    setLoading(true);
    const activeTopic = topic ?? 3;
    if (topic === null) {
      setTopic(activeTopic);
    }
    try {
      let result;
      try {
        result = await requestSupportHumanChat({
          sessionId: sessionId ?? undefined,
          topic: activeTopic,
        });
      } catch {
        result = await askSupportChat({
          topic: activeTopic,
          question: 'Quiero hablar con un humano.',
          sessionId: sessionId ?? undefined,
          requestHuman: true,
        });
        if (!result.session) {
          throw new Error('No se pudo conectar con soporte. Recarga la página e inténtalo de nuevo.');
        }
      }
      blockSessionTopicSyncRef.current = false;
      applySession(result.session, { full: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo solicitar atención humana';
      setError(msg);
      setMessages((prev) => [...prev, { role: 'bot', text: msg }]);
    } finally {
      setLoading(false);
    }
  };

  const isDark = theme === 'dark';

  const panelShell = isDark
    ? 'bg-gray-900 border-gray-700 text-gray-100'
    : 'bg-white border-gray-200 text-gray-900';

  const mutedText = isDark ? 'text-gray-400' : 'text-gray-600';
  const inputSurface = isDark
    ? 'bg-gray-800 border-gray-600 text-gray-100 placeholder:text-gray-500'
    : 'bg-gray-50 border-gray-200 text-gray-900 placeholder:text-gray-400';

  const barSurface = isDark
    ? 'bg-gray-900/95 border-t border-gray-700 backdrop-blur-md'
    : 'bg-white/95 border-t border-gray-200 backdrop-blur-md';

  const secondaryBtn = isDark
    ? 'border-gray-600 bg-gray-800 text-gray-100 hover:bg-gray-700'
    : 'border-gray-200 bg-white text-gray-800 hover:bg-gray-50';

  const iconBtn = isDark
    ? 'border-gray-600 bg-gray-800 text-gray-200 hover:bg-gray-700'
    : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50';

  const expandAssistant = () => setExpanded(true);

  const confirmNavigate = (action: SupportChatAction) => {
    if (action.type !== 'navigate') return;
    const ok = window.confirm(`¿Abrir «${action.label}» en el portal?`);
    if (!ok) return;
    navigate(action.href);
  };

  const collapsedPlaceholder =
    topic === null
      ? 'Asistente atoo — toca para escribir'
      : humanMode
        ? 'Mensaje para el equipo…'
        : 'Pregunta al asistente…';

  const attachFile = () => {
    expandAssistant();
    window.setTimeout(() => fileInputRef.current?.click(), 50);
  };

  const topicCards = (
    <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2.5">
      {topics.map((t) => {
        const Icon = TOPIC_ICON[t.id] ?? Bot;
        const emergency = t.id === EMERGENCY_TOPIC_ID;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => startTopic(t.id)}
            className={`text-left rounded-2xl border p-3.5 min-h-[4.25rem] transition-colors active:scale-[0.99] ${topicAccentClass(t.id, theme)}`}
          >
            <div className="flex items-center gap-3">
              <span
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                  emergency
                    ? 'bg-red-500/15 text-red-600 dark:text-red-300'
                    : 'bg-gradient-to-br from-[#1A1FE8]/15 to-[#3D42F0]/10 text-[#1A1FE8]'
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block font-semibold text-sm leading-tight">{t.label}</span>
                <span className={`block text-xs mt-0.5 ${mutedText}`}>
                  {emergency ? '123 · reporte · manual' : `${t.emoji} Asistente IA`}
                </span>
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );

  const conversationMessages = (
    <div
      ref={scrollRef}
      className={`flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3 text-sm overscroll-contain ${isDark ? 'bg-gray-950/40' : 'bg-gray-50/80'}`}
    >
      {messages.length === 0 && (showTopicPicker || topic === null) && (
        <div className="space-y-4">
          <div className="flex items-start gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#1A1FE8] to-[#3D42F0] text-white shadow-md">
              <Bot className="h-5 w-5" aria-hidden />
            </div>
            <div
              className={`max-w-[92%] rounded-2xl rounded-tl-md px-3.5 py-2.5 shadow-sm ${
                isDark ? 'bg-gray-800 border border-gray-700' : 'bg-white border border-gray-100'
              }`}
            >
              <p className="font-medium">Hola 👋 Soy tu asistente atoo.</p>
              <p className={`mt-1 text-xs leading-relaxed ${mutedText}`}>
                Elige un tema para orientar las respuestas con los documentos de tu plan.
                {vehicleLabel && (
                  <>
                    {' '}
                    Vehículo registrado: <strong className="font-semibold">{vehicleLabel}</strong>.
                  </>
                )}
              </p>
            </div>
          </div>
          <div>
            <p className={`text-xs font-semibold uppercase tracking-wide mb-2.5 ${mutedText}`}>
              ¿Sobre qué necesitas ayuda?
            </p>
            {topicCards}
          </div>
        </div>
      )}

      {messages.map((m, i) => (
        <div
          key={`${m.role}-${i}-${m.text.slice(0, 24)}`}
          className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 whitespace-pre-wrap shadow-sm ${
            m.role === 'user'
              ? 'ml-auto bg-gradient-to-br from-[#1A1FE8] to-[#3D42F0] text-white rounded-br-md'
              : m.role === 'agent'
                ? 'bg-emerald-600 text-white rounded-bl-md'
                : isDark
                  ? 'bg-gray-800 border border-gray-700 rounded-bl-md'
                  : 'bg-white border border-gray-100 rounded-bl-md'
          }`}
        >
          {m.role === 'agent' && (
            <span className="text-[10px] block opacity-80 mb-1 uppercase tracking-wide">Equipo atoo</span>
          )}
          {m.role === 'bot' ? <SupportChatMarkdown text={m.text} /> : m.text}
          {m.attachment && <SupportChatAttachment attachment={m.attachment} />}
          {m.role === 'bot' && m.actions && m.actions.length > 0 && (
            <div className="flex flex-col gap-1.5 mt-2.5 pt-2 border-t border-black/10 dark:border-white/10">
              {m.actions.map((action) => (
                <button
                  key={`${action.href}-${action.label}`}
                  type="button"
                  onClick={() => confirmNavigate(action)}
                  className={`w-full text-left rounded-xl px-3 py-2 text-xs font-semibold border transition-colors ${
                    isDark
                      ? 'border-[#1A1FE8]/40 bg-[#1A1FE8]/15 hover:bg-[#1A1FE8]/25 text-white'
                      : 'border-[#1A1FE8]/30 bg-[#1A1FE8]/5 hover:bg-[#1A1FE8]/10 text-[#1A1FE8]'
                  }`}
                >
                  {action.label} →
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      {loading && (
        <div className={`flex items-center gap-2 ${mutedText}`}>
          <Loader2 className="w-4 h-4 animate-spin" />{' '}
          {humanMode ? 'Enviando…' : 'Consultando documentos…'}
        </div>
      )}

      {topic === EMERGENCY_TOPIC_ID && emergencyPhase === 'menu' && (
        <div className="grid gap-2 pt-2 border-t border-dashed border-gray-300 dark:border-gray-600">
          <p className="text-xs font-semibold text-red-600 dark:text-red-300">Menú de emergencia</p>
          <button
            type="button"
            onClick={showEmergencySafetyGuide}
            className={`text-left rounded-2xl border px-3.5 py-3 text-sm font-medium ${topicAccentClass(EMERGENCY_TOPIC_ID, theme)}`}
          >
            🛡️ Seguridad y teléfonos en Bogotá (123, 125, 119…)
          </button>
          <button
            type="button"
            onClick={startEmergencyReportForm}
            className={`text-left rounded-2xl border px-3.5 py-3 text-sm font-medium ${topicAccentClass(EMERGENCY_TOPIC_ID, theme)}`}
          >
            📋 Reportar accidente o situación grave (avisar a atoo)
          </button>
          <button
            type="button"
            onClick={startEmergencyAiChat}
            className={`text-left rounded-2xl border px-3.5 py-3 text-sm font-medium ${isDark ? 'border-gray-600 bg-gray-800 hover:bg-gray-700' : 'border-gray-200 bg-white hover:border-[#1A1FE8]/35'}`}
          >
            🤖 Consultar manual de emergencia con IA
          </button>
        </div>
      )}

      {messages.length > 0 && (showTopicPicker || topic === null) && topics.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-dashed border-gray-300 dark:border-gray-600">
          <p className={`text-xs font-medium ${mutedText}`}>Elige otro tema:</p>
          {topicCards}
        </div>
      )}
    </div>
  );

  const composeInputPlaceholder =
    topic === EMERGENCY_TOPIC_ID
      ? 'Pregunta de emergencia, foto o video…'
      : humanMode
        ? 'Mensaje o adjunto para el equipo…'
        : 'Pregunta, foto o video…';

  const composeActions = (dense: boolean) => (
    <div className={`flex items-center gap-2 ${dense ? '' : 'w-full'}`}>
      <button
        type="button"
        onClick={() => (dense ? attachFile() : fileInputRef.current?.click())}
        disabled={loading}
        className={`shrink-0 rounded-xl border p-2.5 disabled:opacity-40 min-h-11 min-w-11 flex items-center justify-center ${iconBtn}`}
        aria-label="Adjuntar foto o video"
      >
        <ImagePlus className="w-5 h-5" />
      </button>
      <input
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        onFocus={() => {
          if (!expanded) expandAssistant();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void handleSend();
        }}
        placeholder={dense ? collapsedPlaceholder : composeInputPlaceholder}
        className={`flex-1 min-w-0 rounded-xl border px-3 py-2.5 text-sm min-h-11 ${inputSurface}`}
      />
      <button
        type="button"
        disabled
        title="Voz en tiempo real — próximamente"
        aria-label="Voz en tiempo real, próximamente"
        className={`shrink-0 rounded-xl border border-dashed p-2.5 opacity-50 min-h-11 min-w-11 flex items-center justify-center ${iconBtn}`}
      >
        <Mic className="w-5 h-5" />
      </button>
      <button
        type="button"
        disabled={!canAsk}
        onClick={() => {
          if (topic === null) {
            expandAssistant();
            return;
          }
          void handleSend();
        }}
        className="shrink-0 rounded-xl bg-[#1A1FE8] text-white p-2.5 disabled:opacity-40 min-h-11 min-w-11 flex items-center justify-center"
        aria-label="Enviar mensaje"
      >
        <Send className="w-5 h-5" />
      </button>
    </div>
  );

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        className="hidden"
        onChange={(e) => onPickFile(e.target.files?.[0] ?? null)}
      />

      {expanded && (
        <button
          type="button"
          aria-label="Cerrar asistente"
          className="fixed inset-0 z-[55] bg-black/40"
          onClick={() => setExpanded(false)}
        />
      )}

      {expanded && (
        <div
          role="dialog"
          aria-label="Asistente atoo"
          className={`fixed z-[60] flex flex-col overflow-hidden border shadow-2xl inset-x-0 bottom-0 max-h-[min(92dvh,720px)] rounded-t-3xl md:inset-x-auto md:left-auto md:right-4 md:bottom-4 md:w-[min(100vw-2rem,28rem)] md:max-h-[min(85dvh,640px)] md:rounded-3xl ${panelShell}`}
          style={{
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            marginBottom: 'max(0px, env(safe-area-inset-bottom, 0px))',
          }}
        >
          <header
            className={`flex items-center gap-3 px-4 py-3 border-b shrink-0 ${isDark ? 'border-gray-700 bg-gray-900' : 'border-gray-100 bg-white'}`}
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#1A1FE8] to-[#3D42F0] text-white shadow-md">
              <Bot className="h-5 w-5" aria-hidden />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold leading-tight">Asistente atoo</p>
              <p className={`text-xs truncate ${mutedText}`}>Documentos de tu plan · IA y equipo humano</p>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              aria-label="Minimizar"
              className={`rounded-xl p-2 min-h-10 min-w-10 flex items-center justify-center ${iconBtn}`}
            >
              <X className="w-5 h-5" />
            </button>
          </header>

          {emergencyQueueMode && (
            <div className="px-3 py-2 text-xs bg-red-500/15 text-red-900 dark:text-red-100 border-b border-red-500/30">
              Reporte enviado a atoo. Seguimiento empresarial en horario laboral (lun–vie 8:00–18:00). Puedes
              seguir consultando la IA abajo.
            </div>
          )}
          {humanMode && !emergencyQueueMode && (
            <div className="px-3 py-2 text-xs bg-amber-500/15 text-amber-800 dark:text-amber-200 border-b border-amber-500/30">
              Un agente de atoo atenderá esta conversación pronto. Puedes seguir escribiendo aquí.
            </div>
          )}

          {conversationMessages}

          <footer
            className={`shrink-0 p-3 border-t space-y-2.5 ${isDark ? 'border-gray-700 bg-gray-900' : 'border-gray-100 bg-white'}`}
          >
            {topic === EMERGENCY_TOPIC_ID && emergencyPhase === 'report' && (
              <div className="space-y-2 text-sm">
                <label className="block text-xs opacity-80">
                  Tipo de situación
                  <select
                    value={reportSituation}
                    onChange={(e) => setReportSituation(e.target.value)}
                    className={`mt-1 w-full rounded-xl border px-3 py-2 ${
                      theme === 'dark' ? 'bg-white/5 border-blue-600/30' : 'border-gray-200'
                    }`}
                  >
                    {EMERGENCY_SITUATIONS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs opacity-80">
                  Ubicación en Bogotá (barrio, dirección o referencia)
                  <input
                    value={reportLocation}
                    onChange={(e) => setReportLocation(e.target.value)}
                    className={`mt-1 w-full rounded-xl border px-3 py-2 ${
                      theme === 'dark' ? 'bg-white/5 border-blue-600/30' : 'border-gray-200'
                    }`}
                    placeholder="Ej.: Autopista Norte, calle 100…"
                  />
                </label>
                <label className="block text-xs opacity-80">
                  Qué ocurrió
                  <textarea
                    value={reportDescription}
                    onChange={(e) => setReportDescription(e.target.value)}
                    rows={3}
                    className={`mt-1 w-full rounded-xl border px-3 py-2 resize-none ${
                      theme === 'dark' ? 'bg-white/5 border-blue-600/30' : 'border-gray-200'
                    }`}
                    placeholder="Describe el accidente, daños, si hay heridos…"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={reportSafe}
                    onChange={(e) => setReportSafe(e.target.checked)}
                  />
                  Confirmo que estoy a salvo en este momento
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="flex-1 rounded-xl border border-inherit py-2 text-sm"
                    onClick={() => setEmergencyPhase('menu')}
                  >
                    Volver
                  </button>
                  <button
                    type="button"
                    disabled={
                      loading ||
                      reportLocation.trim().length < 3 ||
                      reportDescription.trim().length < 10
                    }
                    onClick={() => void submitEmergencyReport()}
                    className="flex-1 rounded-xl bg-red-600 text-white py-2 text-sm font-medium disabled:opacity-40"
                  >
                    Enviar reporte a atoo
                  </button>
                </div>
              </div>
            )}

            {topic !== null && emergencyPhase !== 'menu' && emergencyPhase !== 'report' && (
              <>
                {pendingFile && pendingPreviewUrl && (
                  <div className="relative rounded-xl border border-inherit p-2">
                    {pendingFile.type.startsWith('video/') ? (
                      <video src={pendingPreviewUrl} controls className="max-h-32 rounded-lg w-full" />
                    ) : (
                      <img src={pendingPreviewUrl} alt="" className="max-h-32 rounded-lg object-contain" />
                    )}
                    <button
                      type="button"
                      className="absolute top-1 right-1 rounded-full bg-black/60 text-white p-1"
                      aria-label="Quitar archivo"
                      onClick={clearPendingFile}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
                {composeActions(false)}
              </>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-medium min-h-11 ${secondaryBtn}`}
                onClick={openTopicPicker}
              >
                Cambiar tema
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleRequestHuman()}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-medium min-h-11 disabled:opacity-50 ${secondaryBtn}`}
              >
                <UserRound className="w-4 h-4 shrink-0" />
                <span className="truncate">Hablar con una persona</span>
              </button>
              <a
                href={buildWhatsAppSupportUrl('dashboard')}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-semibold min-h-11 ${
                  isDark
                    ? 'border-green-600/50 bg-green-950/40 text-green-300 hover:bg-green-950/60'
                    : 'border-green-200 bg-green-50 text-green-800 hover:bg-green-100'
                }`}
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                WhatsApp
              </a>
            </div>
            {error && <p className="text-xs text-red-500">{error}</p>}
          </footer>
        </div>
      )}

      {!expanded && (
        <div
          className={`fixed inset-x-0 bottom-0 z-50 ${barSurface} shadow-[0_-4px_24px_rgba(0,0,0,0.08)]`}
          style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="max-w-3xl mx-auto px-3 pt-2">
            <button
              type="button"
              className="w-full text-left text-xs font-medium text-[#1A1FE8] py-1 mb-1"
              onClick={expandAssistant}
            >
              Asistente atoo — ver conversación
            </button>
            {composeActions(true)}
          </div>
        </div>
      )}
    </>
  );
}

/** @deprecated use DriverSupportAssistant */
export const DashboardSupportChat = DriverSupportAssistant;
