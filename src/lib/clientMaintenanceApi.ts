import { apiFetch } from './http';

export type MaintenanceVisitStatus = 'completed' | 'due' | 'upcoming' | 'unknown';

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

export async function registerClientOdometer(body: {
  odometerKm: number;
  recordedAt?: string;
  confirmDecrease?: boolean;
}): Promise<ClientMaintenanceDashboard> {
  const res = await apiFetch('/api/v1/client/maintenance/odometer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 409 && data.code === 'ODOMETER_DECREASE') {
    const err = new Error(data.error ?? 'Kilometraje menor al anterior.') as Error & {
      code: string;
      previousKm: number;
      attemptedKm: number;
    };
    err.code = 'ODOMETER_DECREASE';
    err.previousKm = data.previousKm;
    err.attemptedKm = data.attemptedKm;
    throw err;
  }
  if (!res.ok) throw new Error(data.error ?? 'No se pudo guardar el kilometraje.');
  return data.maintenance as ClientMaintenanceDashboard;
}