import type { SupportChatSessionDto } from './supportChatApi';

export function supportChatStatusLabel(
  status: SupportChatSessionDto['status'] | undefined,
): string {
  switch (status) {
    case 'human_requested':
      return 'Esperando al equipo';
    case 'human_active':
      return 'Hablando con el equipo';
    case 'closed':
      return 'Cerrada';
    default:
      return 'Asistente IA';
  }
}

export function supportChatStatusBadgeClass(
  status: SupportChatSessionDto['status'] | undefined,
  isDark: boolean,
): string {
  switch (status) {
    case 'human_requested':
      return isDark
        ? 'bg-amber-950/50 text-amber-200 border-amber-700/40'
        : 'bg-amber-50 text-amber-900 border-amber-200';
    case 'human_active':
      return isDark
        ? 'bg-emerald-950/50 text-emerald-200 border-emerald-700/40'
        : 'bg-emerald-50 text-emerald-900 border-emerald-200';
    case 'closed':
      return isDark
        ? 'bg-gray-800 text-gray-400 border-gray-600'
        : 'bg-gray-100 text-gray-600 border-gray-200';
    default:
      return isDark
        ? 'bg-[#1A1FE8]/15 text-blue-200 border-[#1A1FE8]/30'
        : 'bg-[#1A1FE8]/10 text-[#1A1FE8] border-[#1A1FE8]/25';
  }
}