import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { SupportChatSessionDto } from '../../lib/supportChatApi';

type SupportAssistantContextValue = {
  activeSessionId: string | null;
  setActiveSessionId: (id: string | null) => void;
  sessionSnapshot: SupportChatSessionDto | null;
  setSessionSnapshot: (session: SupportChatSessionDto | null) => void;
  refreshHistoryKey: number;
  bumpHistoryRefresh: () => void;
};

const SupportAssistantContext = createContext<SupportAssistantContextValue | null>(null);

export function SupportAssistantProvider({ children }: { children: ReactNode }) {
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sessionSnapshot, setSessionSnapshot] = useState<SupportChatSessionDto | null>(null);
  const [refreshHistoryKey, setRefreshHistoryKey] = useState(0);
  const bumpHistoryRefresh = useCallback(() => {
    setRefreshHistoryKey((n) => n + 1);
  }, []);

  const value = useMemo(
    () => ({
      activeSessionId,
      setActiveSessionId,
      sessionSnapshot,
      setSessionSnapshot,
      refreshHistoryKey,
      bumpHistoryRefresh,
    }),
    [activeSessionId, sessionSnapshot, refreshHistoryKey, bumpHistoryRefresh],
  );

  return (
    <SupportAssistantContext.Provider value={value}>{children}</SupportAssistantContext.Provider>
  );
}

export function useSupportAssistant() {
  const ctx = useContext(SupportAssistantContext);
  if (!ctx) {
    throw new Error('useSupportAssistant debe usarse dentro de SupportAssistantProvider');
  }
  return ctx;
}