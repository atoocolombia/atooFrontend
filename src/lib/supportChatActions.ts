import type { SupportChatAction } from './supportAssistantNav';

const MARKER = '\n<!--atoo-actions:';

export function parseSupportChatActions(text: string): { text: string; actions: SupportChatAction[] } {
  const idx = text.lastIndexOf(MARKER);
  if (idx === -1) return { text, actions: [] };
  const end = text.indexOf('-->', idx);
  if (end === -1) return { text, actions: [] };
  const encoded = text.slice(idx + MARKER.length, end);
  const visible = text.slice(0, idx).trimEnd();
  try {
    const parsed = JSON.parse(decodeURIComponent(encoded)) as SupportChatAction[];
    if (!Array.isArray(parsed)) return { text: visible, actions: [] };
    const actions = parsed.filter(
      (a) => a?.type === 'navigate' && typeof a.href === 'string' && typeof a.label === 'string',
    );
    return { text: visible, actions };
  } catch {
    return { text: visible, actions: [] };
  }
}

export function mergeSupportChatActions(
  answer: string,
  fromApi?: SupportChatAction[],
): { text: string; actions: SupportChatAction[] } {
  const parsed = parseSupportChatActions(answer);
  if (fromApi?.length) {
    const merged = [...parsed.actions];
    for (const a of fromApi) {
      if (!merged.some((m) => m.href === a.href)) merged.push(a);
    }
    return { text: parsed.text, actions: merged };
  }
  return parsed;
}