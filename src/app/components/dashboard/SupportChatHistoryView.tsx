import { Bot, ChevronRight, Loader2, MessageSquarePlus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useTheme } from '../../contexts/ThemeContext';
import { useSupportAssistant } from '../../contexts/SupportAssistantContext';
import {
  createSupportChatSession,
  fetchSupportChatSession,
  fetchSupportChatSessions,
  isHumanSupportChatStatus,
  resumeSupportChatSession,
  returnSupportChatToAssistant,
  type SupportChatMessageDto,
  type SupportChatSessionDto,
  type SupportChatSessionSummaryDto,
} from '../../../lib/supportChatApi';
import {
  supportChatStatusBadgeClass,
  supportChatStatusLabel,
} from '../../../lib/supportChatSessionStatus';
import { parseSupportChatActions } from '../../../lib/supportChatActions';
import { SupportChatMarkdown } from '../../../lib/supportChatMarkdown';

function formatDay(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('es-CO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function groupByDay(rows: SupportChatSessionSummaryDto[]) {
  const map = new Map<string, SupportChatSessionSummaryDto[]>();
  for (const row of rows) {
    const key = row.updatedAt.slice(0, 10);
    const list = map.get(key) ?? [];
    list.push(row);
    map.set(key, list);
  }
  return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
}

function MessageBubble({ m, isDark }: { m: SupportChatMessageDto; isDark: boolean }) {
  const parsed = m.role === 'bot' ? parseSupportChatActions(m.text) : { text: m.text, actions: [] };
  return (
    <div
      className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap shadow-sm ${
        m.role === 'user'
          ? 'ml-auto bg-gradient-to-br from-[#1A1FE8] to-[#3D42F0] text-white'
          : m.role === 'agent'
            ? 'bg-emerald-600 text-white'
            : isDark
              ? 'bg-gray-800 border border-gray-700 text-gray-100'
              : 'bg-white border border-gray-100 text-gray-900'
      }`}
    >
      {m.role === 'bot' ? <SupportChatMarkdown text={parsed.text} /> : parsed.text}
    </div>
  );
}

export function SupportChatHistoryView() {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const navigate = useNavigate();
  const { activeSessionId, setActiveSessionId, setSessionSnapshot, refreshHistoryKey, bumpHistoryRefresh } =
    useSupportAssistant();
  const [sessions, setSessions] = useState<SupportChatSessionSummaryDto[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(activeSessionId);
  const [detailLoading, setDetailLoading] = useState(false);
  const [messages, setMessages] = useState<SupportChatMessageDto[]>([]);
  const [detailTopic, setDetailTopic] = useState<string | null>(null);
  const [detailStatus, setDetailStatus] = useState<SupportChatSessionDto['status'] | null>(null);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const rows = await fetchSupportChatSessions();
      setSessions(rows);
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList, refreshHistoryKey]);

  const grouped = useMemo(() => groupByDay(sessions), [sessions]);

  const openSession = async (id: string) => {
    setSelectedId(id);
    setDetailLoading(true);
    try {
      const session = await resumeSupportChatSession(id);
      setActiveSessionId(session.id);
      setSessionSnapshot(session);
      setMessages(session.messages);
      setDetailStatus(session.status);
      setDetailTopic(
        sessions.find((s) => s.id === id)?.topicLabel ??
          (session.topic ? `Tema ${session.topic}` : 'Asistente'),
      );
    } catch {
      const session = await fetchSupportChatSession(id);
      if (session) {
        setMessages(session.messages);
        setDetailTopic(session.topic ? `Tema ${session.topic}` : 'Asistente');
      }
    } finally {
      setDetailLoading(false);
    }
  };

  const startNew = async () => {
    setDetailLoading(true);
    try {
      const session = await createSupportChatSession();
      setSelectedId(session.id);
      setActiveSessionId(session.id);
      setSessionSnapshot(session);
      setMessages([]);
      setDetailTopic('Nueva conversación');
      setDetailStatus(session.status);
      bumpHistoryRefresh();
      await loadList();
    } finally {
      setDetailLoading(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Bot className="w-7 h-7 text-[#1A1FE8]" />
            Asistente atoo
          </h1>
          <p className={`text-sm mt-1 ${isDark ? 'text-gray-400' : 'text-gray-600'}`}>
            Historial de conversaciones. Sigue escribiendo desde la barra inferior del portal.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void startNew()}
          className="inline-flex items-center gap-2 rounded-xl bg-[#1A1FE8] text-white px-4 py-2.5 text-sm font-semibold shadow-md"
        >
          <MessageSquarePlus className="w-4 h-4" />
          Nueva conversación
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div
          className={`rounded-2xl border p-4 ${isDark ? 'border-gray-700 bg-gray-900/50' : 'border-gray-200 bg-white'}`}
        >
          <h2 className="font-semibold mb-3 text-sm uppercase tracking-wide opacity-70">Por fecha</h2>
          {loadingList ? (
            <p className="text-sm text-gray-500 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Cargando…
            </p>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-gray-500">Aún no hay conversaciones. Escribe en la barra inferior.</p>
          ) : (
            <div className="space-y-4 max-h-[min(55vh,420px)] overflow-y-auto">
              {grouped.map(([day, items]) => (
                <div key={day}>
                  <p className="text-xs font-semibold mb-2 capitalize opacity-60">{formatDay(items[0].updatedAt)}</p>
                  <ul className="space-y-2">
                    {items.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => void openSession(s.id)}
                          className={`w-full text-left rounded-xl border px-3 py-3 flex items-center gap-2 transition-colors ${
                            selectedId === s.id
                              ? 'border-[#1A1FE8]/50 bg-[#1A1FE8]/10'
                              : isDark
                                ? 'border-gray-700 hover:bg-gray-800'
                                : 'border-gray-100 hover:bg-gray-50'
                          }`}
                        >
                          <span className="flex-1 min-w-0">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-medium truncate">
                                {s.topicLabel ?? 'Asistente'} · {s.messageCount} mensajes
                              </span>
                              <span
                                className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${supportChatStatusBadgeClass(s.status, isDark)}`}
                              >
                                {supportChatStatusLabel(s.status)}
                              </span>
                            </span>
                            <span className="block text-xs opacity-60 truncate">{s.preview}</span>
                          </span>
                          <ChevronRight className="w-4 h-4 shrink-0 opacity-50" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>

        <div
          className={`rounded-2xl border p-4 min-h-[280px] flex flex-col ${isDark ? 'border-gray-700 bg-gray-900/50' : 'border-gray-200 bg-white'}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="font-semibold text-sm">
              {selectedId ? detailTopic ?? 'Conversación' : 'Selecciona una conversación'}
            </h2>
            {selectedId && detailStatus && (
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${supportChatStatusBadgeClass(detailStatus, isDark)}`}
              >
                {supportChatStatusLabel(detailStatus)}
              </span>
            )}
          </div>
          {selectedId && isHumanSupportChatStatus(detailStatus ?? undefined) && (
            <button
              type="button"
              className="mb-3 w-full rounded-xl border border-[#1A1FE8]/40 bg-[#1A1FE8]/10 text-[#1A1FE8] text-xs font-semibold py-2"
              onClick={() => {
                void (async () => {
                  setDetailLoading(true);
                  try {
                    const session = await returnSupportChatToAssistant({ sessionId: selectedId });
                    setActiveSessionId(session.id);
                    setSessionSnapshot(session);
                    setMessages(session.messages);
                    setDetailStatus(session.status);
                    bumpHistoryRefresh();
                    await loadList();
                  } finally {
                    setDetailLoading(false);
                  }
                })();
              }}
            >
              Volver al asistente automático
            </button>
          )}
          {detailLoading ? (
            <p className="text-sm text-gray-500 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Abriendo…
            </p>
          ) : !selectedId ? (
            <p className="text-sm text-gray-500">Elige un hilo a la izquierda o crea uno nuevo.</p>
          ) : (
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {messages.length === 0 ? (
                <p className="text-sm text-gray-500">Sin mensajes todavía.</p>
              ) : (
                messages.map((m) => <MessageBubble key={m.id} m={m} isDark={isDark} />)
              )}
            </div>
          )}
          {selectedId && (
            <p className={`text-xs mt-3 pt-3 border-t ${isDark ? 'border-gray-700 text-gray-400' : 'border-gray-100 text-gray-500'}`}>
              Para continuar, usa la barra del asistente abajo.{' '}
              <button
                type="button"
                className="text-[#1A1FE8] font-medium underline"
                onClick={() => navigate('/dashboard?view=assistant')}
              >
                Mantente en esta vista
              </button>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}