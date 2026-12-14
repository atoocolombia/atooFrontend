/** Destinos alineados con el whitelist del backend (`/api/v1/support/chat/nav-destinations`). */

export type SupportChatNavigateAction = {
  type: 'navigate';
  destinationId: string;
  label: string;
  href: string;
};

export type SupportChatAction = SupportChatNavigateAction;