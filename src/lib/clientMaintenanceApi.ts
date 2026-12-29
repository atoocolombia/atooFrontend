import { apiFetch } from './http';

export type MaintenanceVisitStatus = 'completed' | 'due' | 'upcoming' | 'later' | 'unknown';

export type ClientMaintenanceDashboard = {
  planId: 'NAMMI01' | 'SKYEV01' | null;
  vehicleName: string | null;
  deliveredAtIso: string | null;
  disclaimer: string;
  needsDeliveryDate: boolean;
  needsOdometer: boolean;
  latestOdometerKm: number | null;
  latestOdometerRecordedAtIso: string | null;
  next: {
    title: string;
    action: string;
    dueByKm: number | null;
    dueByDateIso: string | null;
    trigger: 'km' | 'date' | 'either' | 'unknown';
    kmRemaining: number | null;
    daysRemaining: number | null;
    overdue: boolean;
    visitId: string | null;
  } | null;
  completedVisits: Array<{
    visitId: string;
    title: string;
    summary: string;
    performedAtIso: string;
    odometerKm: number | null;
    notes: string | null;
  }>;
  overdueVisits: Array<{
    id: string;
    title: string;
    summary: string;
    targetKm: number;
    targetDateIso: string | null;
  }>;
  remainingVisits: Array<{
    id: string;
    title: string;
    summary: string;
    targetKm: number;
    targetDateIso: string | null;
  }>;
  visits: Array<{
    id: string;
    title: string;
    summary: string;
    targetKm: number;
    targetDateIso: string | null;
    status: MaintenanceVisitStatus;
    completedAtIso: string | null;
  }>;
  components: Array<{
    id: string;
    title: string;
    action: string;
    intervalLabel: string;
    intensiveNote: string | null;
  }>;
  recentEvents: Array<{
    planItemKey: string;
    performedAtIso: string;
    odometerKm: number | null;
    notes: string | null;
  }>;
};

export async function fetchClientMaintenance(): Promise<ClientMaintenanceDashboard> {
  const res = await apiFetch('/api/v1/client/maintenance');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'No se pudo cargar mantenimientos.');
  return data.maintenance as ClientMaintenanceDashboard;
}