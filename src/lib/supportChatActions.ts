import type { SupportChatAction } from './supportAssistantNav';

const MARKER = '\n<!--atoo-actions:';
const MARKER_INLINE = '<!--atoo-actions:';
const MARKER_REGEX = /<!--atoo-actions:[\s\S]*?-->/g;

/** Elimina el payload de acciones (nunca debe mostrarse al usuario). */
export function stripSupportChatActionMarkers(text: string): string {
  return text.replace(MARKER_REGEX, '').trimEnd();
}

export function parseSupportChatActions(text: string): { text: string; actions: SupportChatAction[] } {
  const markerIdx = text.lastIndexOf(MARKER);
  const inlineIdx = text.lastIndexOf(MARKER_INLINE);
  const idx = Math.max(markerIdx, inlineIdx);
  if (idx === -1) {
    return { text: stripSupportChatActionMarkers(text), actions: [] };
  }
  const markerLen = markerIdx >= 0 && markerIdx === idx ? MARKER.length : MARKER_INLINE.length;
  const end = text.indexOf('-->', idx);
  if (end === -1) {
    return { text: stripSupportChatActionMarkers(text), actions: [] };
  }
  const encoded = text.slice(idx + markerLen, end);
  const visible = stripSupportChatActionMarkers(text.slice(0, idx));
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