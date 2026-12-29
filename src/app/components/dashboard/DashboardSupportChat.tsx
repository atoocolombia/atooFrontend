import {
  Bot,
  ImagePlus,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  UserRound,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useTheme } from '../../contexts/ThemeContext';
import { useSupportAssistant } from '../../contexts/SupportAssistantContext';
import { buildWhatsAppSupportUrl } from '../../../lib/whatsappSupport';
import {
  askSupportChat,
  askSupportChatWithMedia,
  fetchSupportChatSession,
  isHumanSupportChatStatus,
  returnSupportChatToAssistant,
  requestSupportHumanChat,
  type SupportChatAttachmentDto,
  type SupportChatMessageDto,
  type SupportChatSessionDto,
} from '../../../lib/supportChatApi';
import { SupportChatMarkdown } from '../../../lib/supportChatMarkdown';
import { SupportChatAttachment } from '../../../lib/SupportChatAttachment';
import type { SupportChatAction } from '../../../lib/supportAssistantNav';
import {
  mergeSupportChatActions,
  parseSupportChatActions,
  stripSupportChatActionMarkers,
} from '../../../lib/supportChatActions';
import {
  EMERGENCY_SITUATIONS,
  EMERGENCY_TOPIC_ID,
  fetchSupportEmergencyInfo,
  formatEmergencySafetyMessage,
  reportSupportEmergency,
  type EmergencyInfo,
} from '../../../lib/supportEmergencyApi';
import { useSupportVoiceLive } from '../../../lib/supportVoiceLive';

interface ChatMessage {
  role: 'bot' | 'user' | 'agent';
  text: string;
  attachment?: SupportChatAttachmentDto | null;
  actions?: SupportChatAction[];
}

type DashboardSupportChatProps = {
  userId?: string;
  openOnMount?: boolean;
};

function botFloatFromAnswer(answer: string, actions?: SupportChatAction[]): ChatMessage {
  const merged = mergeSupportChatActions(answer, actions);
  return {
    role: 'bot',
    text: merged.text,
    actions: merged.actions.length ? merged.actions : undefined,
  };
}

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
    if (m.role === 'agent') {
      return { role: m.role, text: stripSupportChatActionMarkers(m.text), attachment: m.attachment ?? null };
    }
    return { role: m.role, text: m.text, attachment: m.attachment ?? null };
  });
}

export function DriverSupportAssistant({ userId, openOnMount }: DashboardSupportChatProps) {
  const { theme } = useTheme();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    activeSessionId,
    setActiveSessionId,
    setSessionSnapshot,
    bumpHistoryRefresh,
  } = useSupportAssistant();

  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [topic, setTopic] = useState<number | null>(null);
  const [chatStatus, setChatStatus] = useState<SupportChatSessionDto['status'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [emergencyInfo, setEmergencyInfo] = useState<EmergencyInfo | null>(null);
  const [emergencyReported, setEmergencyReported] = useState(false);
  const [emergencyPhase, setEmergencyPhase] = useState<'menu' | 'report' | 'chat'>('chat');
  const [reportSituation, setReportSituation] = useState('accidente');
  const [reportLocation, setReportLocation] = useState('');
  const [reportDescription, setReportDescription] = useState('');
  const [reportSafe, setReportSafe] = useState(true);
  const [ephemeralUser, setEphemeralUser] = useState<string | null>(null);
  const [floatMessage, setFloatMessage] = useState<ChatMessage | null>(null);
  const [showThinking, setShowThinking] = useState(false);
  const [emergencyFormOpen, setEmergencyFormOpen] = useState(false);
  const [handoffConfirmOpen, setHandoffConfirmOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const floatStackRef = useRef<HTMLDivElement>(null);
  const userBubbleTimer = useRef<number | null>(null);

  const isDark = theme === 'dark';
  const humanMode = isHumanSupportChatStatus(chatStatus ?? undefined);

  const {
    voiceReady,
    phase: voicePhase,
    isActive: voiceActive,
    error: voiceError,
    voiceErrorVisible,
    startVoice,
    stopVoice,
    clearVoiceError,
  } = useSupportVoiceLive({
    disabled: humanMode || loading,
    onNavigate: (href) => navigate(href),
  });

  const voiceStatusLabel =
    voicePhase === 'connecting'
      ? 'Conectando voz…'
      : voicePhase === 'speaking'
        ? 'Hablando…'
        : voicePhase === 'listening'
          ? 'Escuchando…'
          : null;

  const hasText = question.trim().length >= 3;
  const hasMedia = pendingFile !== null;
  const canSend = (hasText || hasMedia) && !loading;
  const floatVisible = showThinking || floatMessage !== null || ephemeralUser !== null;

  const applySession = useCallback(
    (session: SupportChatSessionDto | null) => {
      if (!session) return;
      setSessionId(session.id);
      setActiveSessionId(session.id);
      setSessionSnapshot(session);
      setChatStatus(session.status);
      setTopic(session.topic);
      setEmergencyReported(Boolean(session.emergencyReported));
      if (session.topic === EMERGENCY_TOPIC_ID) {
        const mapped = mapServerMessages(session.messages);
        const hasReport = Boolean(session.emergencyReported);
        if (hasReport) setEmergencyPhase('chat');
        else if (mapped.some((m) => m.text.includes('Menú de emergencia') || m.text.includes('🆘'))) {
          setEmergencyPhase('menu');
        }
      }
    },
    [setActiveSessionId, setSessionSnapshot],
  );

  const refreshSession = useCallback(async () => {
    const session = await fetchSupportChatSession(activeSessionId ?? sessionId ?? undefined);
    if (session) applySession(session);
    return session;
  }, [activeSessionId, sessionId, applySession]);

  useEffect(() => {
    if (!userId) return;
    void refreshSession().catch(() => undefined);
  }, [userId, activeSessionId, refreshSession]);

  useEffect(() => {
    if (openOnMount) navigate('/dashboard?view=assistant');
  }, [openOnMount, navigate]);

  useEffect(() => {
    const flag = searchParams.get('openSupportChat');
    if (flag !== '1' && flag !== 'true') return;
    navigate('/dashboard?view=assistant');
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('openSupportChat');
        return next;
      },
      { replace: true },
    );
  }, [searchParams, setSearchParams, navigate]);

  const updateAssistantInsets = useCallback(() => {
    const barH = barRef.current?.getBoundingClientRect().height ?? 0;
    const floatH = floatVisible ? floatStackRef.current?.getBoundingClientRect().height ?? 0 : 0;
    const safe = 8;
    const barPx = Math.max(barH, 68);
    document.documentElement.style.setProperty('--atoo-assistant-bar-height', `${Math.ceil(barPx)}px`);
    document.documentElement.style.setProperty(
      '--atoo-assistant-inset',
      `${Math.ceil(barPx + floatH + safe)}px`,
    );
  }, [floatVisible]);

  useLayoutEffect(() => {
    updateAssistantInsets();
    const ro = new ResizeObserver(() => updateAssistantInsets());
    if (barRef.current) ro.observe(barRef.current);
    if (floatStackRef.current) ro.observe(floatStackRef.current);
    window.addEventListener('resize', updateAssistantInsets);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateAssistantInsets);
      document.documentElement.style.removeProperty('--atoo-assistant-bar-height');
      document.documentElement.style.removeProperty('--atoo-assistant-inset');
    };
  }, [updateAssistantInsets, floatVisible, showThinking, floatMessage, ephemeralUser, handoffConfirmOpen]);

  useEffect(() => {
    void fetchSupportEmergencyInfo()
      .then(setEmergencyInfo)
      .catch(() => setEmergencyInfo(null));
  }, []);

  useEffect(() => {
    if (!isHumanSupportChatStatus(chatStatus ?? undefined)) return;
    const id = window.setInterval(() => {
      void refreshSession().then((s) => {
        if (!s) return;
        const mapped = mapServerMessages(s.messages);
        const last = mapped[mapped.length - 1];
        if (last && last.role !== 'user') {
          setFloatMessage(last);
          setShowThinking(false);
        }
        if (!isHumanSupportChatStatus(s.status)) {
          setHandoffConfirmOpen(false);
        }
      });
    }, 5000);
    return () => window.clearInterval(id);
  }, [chatStatus, refreshSession]);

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

  const dismissFloat = () => {
    setFloatMessage(null);
    setShowThinking(false);
    setEphemeralUser(null);
    if (userBubbleTimer.current) window.clearTimeout(userBubbleTimer.current);
  };

  const runNavigateAction = (action: SupportChatAction) => {
    if (action.type !== 'navigate') return;
    dismissFloat();
    navigate(action.href);
  };

  const showBotFloat = (msg: ChatMessage) => {
    setShowThinking(false);
    setEphemeralUser(null);
    setFloatMessage(msg);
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
    if (!canSend) return;
    const q = question.trim();
    const file = pendingFile;
    const userLabel = q || (file?.type.startsWith('video/') ? '(Video adjunto)' : '(Foto adjunta)');
    setQuestion('');
    clearPendingFile();
    setError(null);
    setEphemeralUser(userLabel);
    setShowThinking(true);
    setFloatMessage(null);
    if (userBubbleTimer.current) window.clearTimeout(userBubbleTimer.current);
    userBubbleTimer.current = window.setTimeout(() => setEphemeralUser(null), 2800);

    setLoading(true);
    try {
      const sid = sessionId ?? activeSessionId ?? undefined;
      const result = file
        ? await askSupportChatWithMedia({ question: q, sessionId: sid, file })
        : await askSupportChat({ question: q, sessionId: sid });
      if (result.session) {
        applySession(result.session);
        bumpHistoryRefresh();
        const mapped = mapServerMessages(result.session.messages);
        const last = mapped[mapped.length - 1];
        if (last && last.role !== 'user') showBotFloat(last);
        else if (result.answer) {
          const merged = mergeSupportChatActions(result.answer, result.actions);
          showBotFloat({
            role: 'bot',
            text: merged.text,
            actions: merged.actions.length ? merged.actions : undefined,
          });
        }
      } else {
        const merged = mergeSupportChatActions(result.answer, result.actions);
        showBotFloat({
          role: 'bot',
          text: merged.text,
          actions: merged.actions.length ? merged.actions : undefined,
        });
        if (result.sessionId) setSessionId(result.sessionId);
        bumpHistoryRefresh();
      }
      if (result.session?.topic === EMERGENCY_TOPIC_ID) setEmergencyPhase('menu');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al consultar la IA';
      setError(msg);
      showBotFloat({ role: 'bot', text: msg });
    } finally {
      setLoading(false);
    }
  };

  const handleReturnToAssistant = async (newConversation: boolean) => {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const session = await returnSupportChatToAssistant({
        sessionId: sessionId ?? activeSessionId ?? undefined,
        newConversation,
      });
      applySession(session);
      setHandoffConfirmOpen(false);
      bumpHistoryRefresh();
      const mapped = mapServerMessages(session.messages);
      const last = mapped[mapped.length - 1];
      if (last && last.role !== 'user') showBotFloat(last);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo volver al asistente';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleRequestHuman = async () => {
    if (loading || humanMode) return;
    setHandoffConfirmOpen(false);
    setLoading(true);
    setError(null);
    setShowThinking(true);
    try {
      const result = await requestSupportHumanChat({
        sessionId: sessionId ?? activeSessionId ?? undefined,
      });
      applySession(result.session);
      bumpHistoryRefresh();
      showBotFloat(botFloatFromAnswer(result.answer));
    } catch {
      try {
        const result = await askSupportChat({
          question: 'Quiero hablar con un humano.',
          sessionId: sessionId ?? activeSessionId ?? undefined,
          requestHuman: true,
        });
        if (result.session) applySession(result.session);
        bumpHistoryRefresh();
        showBotFloat(botFloatFromAnswer(result.answer));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo solicitar atención humana';
        showBotFloat({ role: 'bot', text: msg });
      }
    } finally {
      setLoading(false);
    }
  };

  const inputSurface = isDark
    ? 'bg-gray-800 border-gray-600 text-gray-100 placeholder:text-gray-500'
    : 'bg-gray-50 border-gray-200 text-gray-900 placeholder:text-gray-400';
  const barSurface = isDark
    ? 'bg-gray-900/95 border-t border-gray-700 backdrop-blur-md'
    : 'bg-white/95 border-t border-gray-200 backdrop-blur-md';
  const iconBtn = isDark
    ? 'border-gray-600 bg-gray-800 text-gray-200 hover:bg-gray-700'
    : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50';
  const secondaryBtn = isDark
    ? 'border-gray-600 bg-gray-800 text-gray-100 hover:bg-gray-700'
    : 'border-gray-200 bg-white text-gray-800 hover:bg-gray-50';
  const cardShell = isDark
    ? 'bg-gray-900 border-gray-700 text-gray-100'
    : 'bg-white border-gray-200 text-gray-900';

  const emergencyMenu = topic === EMERGENCY_TOPIC_ID && emergencyPhase === 'menu' && (
    <div className="grid gap-2 mt-2 pt-2 border-t border-dashed border-gray-300 dark:border-gray-600 text-sm">
      <button
        type="button"
        className={`text-left rounded-xl border px-3 py-2 ${secondaryBtn}`}
        onClick={() => {
          const text = emergencyInfo
            ? formatEmergencySafetyMessage(emergencyInfo)
            : 'Llama al **123**. Tu seguridad es lo primero.';
          showBotFloat({ role: 'bot', text });
          setEmergencyPhase('chat');
        }}
      >
        🛡️ Seguridad y teléfonos en Bogotá
      </button>
      <button
        type="button"
        className={`text-left rounded-xl border px-3 py-2 ${secondaryBtn}`}
        onClick={() => {
          setEmergencyFormOpen(true);
          setEmergencyPhase('report');
        }}
      >
        📋 Reportar accidente (avisar a atoo)
      </button>
      <button
        type="button"
        className={`text-left rounded-xl border px-3 py-2 ${secondaryBtn}`}
        onClick={() => setEmergencyPhase('chat')}
      >
        🤖 Consultar manual con IA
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

      <div
        className="fixed inset-x-0 z-[48] pointer-events-none px-3 md:px-0 md:left-auto md:right-4 md:max-w-md md:w-full"
        style={{
          bottom:
            'calc(var(--atoo-assistant-bar-height, 5.5rem) + 0.75rem + env(safe-area-inset-bottom, 0px) * 0)',
        }}
      >
        <div
          ref={floatStackRef}
          className="max-w-3xl mx-auto md:ml-auto md:mr-0 space-y-2 pointer-events-auto"
        >
          {ephemeralUser && (
            <div className="flex justify-end">
              <div className="max-w-[88%] rounded-2xl rounded-br-md px-3.5 py-2.5 text-sm bg-gradient-to-br from-[#1A1FE8] to-[#3D42F0] text-white shadow-lg">
                {ephemeralUser}
              </div>
            </div>
          )}

          {(showThinking || floatMessage) && (
            <div className={`relative rounded-2xl border shadow-xl p-3.5 text-sm ${cardShell}`}>
              <button
                type="button"
                aria-label="Cerrar respuesta"
                onClick={dismissFloat}
                className={`absolute top-2 right-2 z-10 rounded-lg p-1.5 ${iconBtn} border`}
              >
                <X className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-2 pr-8 mb-1">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-xl text-white ${
                    floatMessage?.role === 'agent'
                      ? 'bg-emerald-600'
                      : 'bg-gradient-to-br from-[#1A1FE8] to-[#3D42F0]'
                  }`}
                >
                  {floatMessage?.role === 'agent' ? (
                    <UserRound className="w-4 h-4" />
                  ) : (
                    <Bot className="w-4 h-4" />
                  )}
                </div>
                <span className="font-semibold text-xs">
                  {floatMessage?.role === 'agent' ? 'Equipo atoo' : 'Asistente atoo'}
                </span>
              </div>
              <div className="max-h-[min(42vh,16rem)] overflow-y-auto overscroll-contain pr-1 -mr-1">
              {showThinking ? (
                <p className="flex items-center gap-2 text-gray-500 py-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {humanMode ? 'Enviando…' : 'Pensando…'}
                </p>
              ) : floatMessage ? (
                <>
                  {floatMessage.role === 'bot' ? (
                    <SupportChatMarkdown text={floatMessage.text} />
                  ) : (
                    floatMessage.text
                  )}
                  {floatMessage.attachment && (
                    <SupportChatAttachment attachment={floatMessage.attachment} />
                  )}
                  {floatMessage.actions?.map((action) => (
                    <button
                      key={`${action.href}-${action.label}`}
                      type="button"
                      onClick={() => runNavigateAction(action)}
                      className="mt-2 w-full text-left rounded-xl border border-[#1A1FE8]/30 bg-[#1A1FE8]/5 px-3 py-2 text-xs font-semibold text-[#1A1FE8]"
                    >
                      {action.label} →
                    </button>
                  ))}
                  {emergencyMenu}
                </>
              ) : null}
              </div>
            </div>
          )}
        </div>
      </div>

      {emergencyFormOpen && topic === EMERGENCY_TOPIC_ID && (
        <div className="fixed inset-x-0 bottom-0 z-[49] p-3 pointer-events-none">
          <div
            className={`max-w-3xl mx-auto md:ml-auto md:mr-0 md:max-w-md pointer-events-auto rounded-2xl border shadow-2xl p-4 space-y-2 text-sm ${cardShell}`}
            style={{ marginBottom: 'var(--atoo-assistant-inset, 5rem)' }}
          >
            <div className="flex justify-between items-center">
              <span className="font-semibold">Reporte de emergencia</span>
              <button type="button" onClick={() => setEmergencyFormOpen(false)} aria-label="Cerrar">
                <X className="w-5 h-5" />
              </button>
            </div>
            <select
              value={reportSituation}
              onChange={(e) => setReportSituation(e.target.value)}
              className={`w-full rounded-xl border px-3 py-2 ${inputSurface}`}
            >
              {EMERGENCY_SITUATIONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <input
              value={reportLocation}
              onChange={(e) => setReportLocation(e.target.value)}
              placeholder="Ubicación en Bogotá"
              className={`w-full rounded-xl border px-3 py-2 ${inputSurface}`}
            />
            <textarea
              value={reportDescription}
              onChange={(e) => setReportDescription(e.target.value)}
              rows={3}
              placeholder="Qué ocurrió"
              className={`w-full rounded-xl border px-3 py-2 resize-none ${inputSurface}`}
            />
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={reportSafe} onChange={(e) => setReportSafe(e.target.checked)} />
              Confirmo que estoy a salvo
            </label>
            <button
              type="button"
              disabled={
                loading ||
                reportLocation.trim().length < 3 ||
                reportDescription.trim().length < 10
              }
              onClick={() => {
                void (async () => {
                  setLoading(true);
                  try {
                    const session = await reportSupportEmergency({
                      sessionId: sessionId ?? undefined,
                      situation: reportSituation,
                      location: reportLocation.trim(),
                      description: reportDescription.trim(),
                      clientSafe: reportSafe,
                    });
                    applySession(session);
                    setEmergencyFormOpen(false);
                    setEmergencyPhase('chat');
                    setEmergencyReported(true);
                    const mapped = mapServerMessages(session.messages);
                    const last = mapped[mapped.length - 1];
                    if (last) showBotFloat(last);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'No se pudo enviar el reporte');
                  } finally {
                    setLoading(false);
                  }
                })();
              }}
              className="w-full rounded-xl bg-red-600 text-white py-2.5 font-medium disabled:opacity-40"
            >
              Enviar reporte a atoo
            </button>
          </div>
        </div>
      )}

      <div
        ref={barRef}
        data-atoo-assistant-bar
        className={`fixed inset-x-0 bottom-0 z-50 ${barSurface} shadow-[0_-4px_24px_rgba(0,0,0,0.08)]`}
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom, 0px))' }}
      >
        <div className="max-w-3xl mx-auto px-3 pt-2 space-y-2">
          {humanMode && (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[11px] ${
                isDark
                  ? 'border-amber-600/40 bg-amber-950/30 text-amber-100'
                  : 'border-amber-200 bg-amber-50 text-amber-950'
              }`}
            >
              <span className="font-semibold">Hablando con el equipo</span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleReturnToAssistant(false)}
                  className={`rounded-lg border px-2.5 py-1 font-semibold ${
                    isDark ? 'border-amber-500/50 hover:bg-amber-900/40' : 'border-amber-300 bg-white hover:bg-amber-100/80'
                  }`}
                >
                  Volver al asistente
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleReturnToAssistant(true)}
                  className="rounded-lg border border-transparent px-2 py-1 font-medium opacity-80 underline"
                >
                  Nueva conversación IA
                </button>
              </div>
            </div>
          )}

          {handoffConfirmOpen && !humanMode && (
            <div
              className={`rounded-xl border px-3 py-2.5 text-xs space-y-2 ${
                isDark ? 'border-gray-600 bg-gray-800/90' : 'border-gray-200 bg-gray-50'
              }`}
            >
              <p>
                Un miembro del equipo atoo leerá esta conversación y responderá aquí. ¿Confirmas que quieres
                atención humana?
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setHandoffConfirmOpen(false)}
                  className={`rounded-lg border px-3 py-1.5 font-medium ${secondaryBtn}`}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleRequestHuman()}
                  className="rounded-lg bg-[#1A1FE8] text-white px-3 py-1.5 font-semibold"
                >
                  Sí, hablar con el equipo
                </button>
              </div>
            </div>
          )}
          {pendingFile && pendingPreviewUrl && (
            <div className="relative rounded-xl border border-inherit p-2">
              {pendingFile.type.startsWith('video/') ? (
                <video src={pendingPreviewUrl} controls className="max-h-24 rounded-lg w-full" />
              ) : (
                <img src={pendingPreviewUrl} alt="" className="max-h-24 rounded-lg object-contain" />
              )}
              <button
                type="button"
                className="absolute top-1 right-1 rounded-full bg-black/60 text-white p-1"
                onClick={clearPendingFile}
                aria-label="Quitar archivo"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {voiceErrorVisible && voiceError && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs ${
                isDark
                  ? 'border-red-500/50 bg-red-950/40 text-red-200'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
              role="alert"
            >
              <p className="font-medium leading-snug">{voiceError}</p>
              <button
                type="button"
                onClick={() => clearVoiceError()}
                className={`mt-2 rounded-lg border px-2 py-1 font-semibold ${
                  isDark ? 'border-red-400/40' : 'border-red-300'
                }`}
              >
                Entendido
              </button>
            </div>
          )}
          {voiceActive && voiceStatusLabel && (
            <div
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                isDark ? 'border-indigo-500/40 bg-indigo-950/40 text-indigo-200' : 'border-indigo-200 bg-indigo-50 text-indigo-900'
              }`}
            >
              <span className="flex items-center gap-2 font-medium">
                {(voicePhase === 'connecting' || voicePhase === 'listening') && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                )}
                {voicePhase === 'speaking' && (
                  <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse shrink-0" />
                )}
                {voiceStatusLabel}
              </span>
              <button
                type="button"
                onClick={() => stopVoice()}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold ${
                  isDark ? 'border-red-500/50 text-red-300' : 'border-red-200 text-red-700'
                }`}
              >
                <PhoneOff className="w-3.5 h-3.5" />
                Terminar
              </button>
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={loading}
              className={`shrink-0 rounded-xl border p-2.5 min-h-11 min-w-11 flex items-center justify-center disabled:opacity-40 ${iconBtn}`}
              aria-label="Adjuntar foto o video"
            >
              <ImagePlus className="w-5 h-5" />
            </button>
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSend();
              }}
              placeholder={
                humanMode ? 'Mensaje para el equipo…' : 'Pregunta al asistente atoo…'
              }
              className={`flex-1 min-w-0 rounded-xl border px-3 py-2.5 text-sm min-h-11 ${inputSurface}`}
            />
            <button
              type="button"
              disabled={!voiceReady || humanMode || loading || voicePhase === 'connecting'}
              title={
                voiceReady
                  ? voiceActive
                    ? 'Voz activa'
                    : 'Hablar con el asistente por voz'
                  : 'Voz no disponible en este entorno'
              }
              onClick={() => {
                clearVoiceError();
                if (voiceActive) {
                  stopVoice();
                } else {
                  void startVoice();
                }
              }}
              className={`shrink-0 rounded-xl border p-2.5 min-h-11 min-w-11 flex items-center justify-center disabled:opacity-40 ${
                voiceActive
                  ? isDark
                    ? 'border-indigo-400 bg-indigo-950/50 text-indigo-200'
                    : 'border-indigo-400 bg-indigo-50 text-indigo-700'
                  : iconBtn
              }`}
              aria-label={voiceActive ? 'Detener voz' : 'Iniciar voz'}
            >
              {voiceActive ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>
            <button
              type="button"
              disabled={!canSend}
              onClick={() => void handleSend()}
              className="shrink-0 rounded-xl bg-[#1A1FE8] text-white p-2.5 disabled:opacity-40 min-h-11 min-w-11 flex items-center justify-center"
              aria-label="Enviar"
            >
              <Send className="w-5 h-5" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5 pb-1">
            <button
              type="button"
              onClick={() => navigate('/dashboard?view=assistant')}
              className={`rounded-xl border px-2 py-2 text-[11px] font-medium leading-tight ${secondaryBtn}`}
            >
              Historial
            </button>
            <button
              type="button"
              disabled={loading || humanMode}
              onClick={() => setHandoffConfirmOpen(true)}
              className={`rounded-xl border px-2 py-2 text-[11px] font-medium leading-tight disabled:opacity-50 ${secondaryBtn}`}
            >
              <UserRound className="w-3.5 h-3.5 inline mr-0.5" />
              Persona
            </button>
            <a
              href={buildWhatsAppSupportUrl('dashboard')}
              target="_blank"
              rel="noopener noreferrer"
              className={`rounded-xl border px-2 py-2 text-[11px] font-semibold text-center leading-tight ${
                isDark
                  ? 'border-green-600/50 bg-green-950/40 text-green-300'
                  : 'border-green-200 bg-green-50 text-green-800'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5 inline mr-0.5" />
              WhatsApp
            </a>
          </div>
          {(error || voiceError) && (
            <p className="text-xs text-red-500 pb-1">{voiceError ?? error}</p>
          )}
        </div>
      </div>
    </>
  );
}

/** @deprecated use DriverSupportAssistant */
export const DashboardSupportChat = DriverSupportAssistant;