import type { LucideIcon } from 'lucide-react';
import {
  LayoutDashboard,
  Car,
  CreditCard,
  FileText,
  Settings,
  Wrench,
  CalendarClock,
  GraduationCap,
  Bot,
} from 'lucide-react';

export type ClientDashboardViewId =
  | 'progress'
  | 'vehicle'
  | 'payments'
  | 'inspections'
  | 'maintenance'
  | 'documents'
  | 'assistant'
  | 'training'
  | 'settings';

export const DASHBOARD_MENU_ITEMS: {
  id: ClientDashboardViewId;
  label: string;
  icon: LucideIcon;
}[] = [
  { id: 'progress', label: 'Mi Progreso', icon: LayoutDashboard },
  { id: 'vehicle', label: 'Mi Vehículo', icon: Car },
  { id: 'payments', label: 'Pagos', icon: CreditCard },
  { id: 'inspections', label: 'Revisiones', icon: Wrench },
  { id: 'maintenance', label: 'Mantenimientos', icon: CalendarClock },
  { id: 'documents', label: 'Documentos', icon: FileText },
  { id: 'assistant', label: 'Asistente', icon: Bot },
  { id: 'training', label: 'Capacitaciones', icon: GraduationCap },
  { id: 'settings', label: 'Configuración', icon: Settings },
];

/** Por defecto oculto; activar con VITE_CLIENT_PORTAL_SHOW_DASHBOARD_PROGRESS=true */
export function isClientPortalProgressTabVisible(): boolean {
  return import.meta.env.VITE_CLIENT_PORTAL_SHOW_DASHBOARD_PROGRESS === 'true';
}

export function getClientPortalDefaultDashboardView(): ClientDashboardViewId {
  if (isClientPortalProgressTabVisible()) return 'progress';
  const fromEnv = (import.meta.env.VITE_CLIENT_PORTAL_DEFAULT_DASHBOARD_VIEW as string | undefined)?.trim();
  const allowed = new Set(DASHBOARD_MENU_ITEMS.map((m) => m.id));
  if (fromEnv && allowed.has(fromEnv as ClientDashboardViewId)) {
    return fromEnv as ClientDashboardViewId;
  }
  return 'payments';
}

export function getVisibleDashboardMenuItems() {
  return DASHBOARD_MENU_ITEMS.filter(
    (item) => item.id !== 'progress' || isClientPortalProgressTabVisible(),
  );
}

export function getClientDashboardViewIds(): Set<string> {
  return new Set(getVisibleDashboardMenuItems().map((item) => item.id));
}

export function resolveDashboardViewFromQuery(view: string | null): ClientDashboardViewId {
  const visible = getClientDashboardViewIds();
  const normalized =
    view === 'progress' && !isClientPortalProgressTabVisible()
      ? getClientPortalDefaultDashboardView()
      : view;

  if (normalized && visible.has(normalized)) {
    return normalized as ClientDashboardViewId;
  }
  return getClientPortalDefaultDashboardView();
}

/** Vista que se muestra en `/dashboard` sin parámetro `view`. */
export function isCanonicalDashboardView(viewId: string): boolean {
  return viewId === getClientPortalDefaultDashboardView();
}