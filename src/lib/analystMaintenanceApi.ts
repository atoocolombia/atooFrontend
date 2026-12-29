import { apiFetch } from './http';

export type AnalystFleetRow = {
  userId: string;
  clientEmail: string;
  clientName: string;
  vehicleName: string;
  plate: string | null;
  vin: string | null;
  planId: string | null;
  latestOdometerKm: number | null;
  latestOdometerRecordedAtIso: string | null;
  latestReadingId: string | null;
  needsReadingThisWeek: boolean;
  visitOptions: Array<{ id: string; title: string }>;
};

export type BatchOdometerResult = {
  userId: string;
  ok: boolean;
  error?: string;
  code?: string;
  previousKm?: number;
  readingId?: string;
};

export async function fetchAnalystFleetOdometer(): Promise<{
  weekLabel: string;
  rows: AnalystFleetRow[];
}> {
  const res = await apiFetch('/api/v1/analyst/maintenance/fleet-odometer');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'No se pudo cargar la flota.');
  return data;
}

export async function saveAnalystOdometerBatch(
  readings: Array<{
    userId: string;
    odometerKm: number;
    recordedAt?: string;
    correctsReadingId?: string | null;
    voidReason?: string | null;
  }>,
): Promise<{ results: BatchOdometerResult[]; okCount: number; total: number }> {
  const res = await apiFetch('/api/v1/analyst/maintenance/odometer/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ readings }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 400) throw new Error(data.error ?? 'Solicitud inválida.');
  return data;
}

export async function registerAnalystMaintenanceDone(body: {
  userId: string;
  planItemKey: string;
  performedAt: string;
  odometerKm?: number | null;
  notes?: string | null;
}): Promise<void> {
  const res = await apiFetch('/api/v1/analyst/maintenance/record', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'No se pudo registrar el mantenimiento.');
}

export async function fetchOdometerHistory(userId: string) {
  const res = await apiFetch(`/api/v1/analyst/maintenance/odometer/history/${encodeURIComponent(userId)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'No se pudo cargar historial.');
  return data.history as Array<{
    id: string;
    odometerKm: number;
    recordedAtIso: string;
    source: string;
    registeredByEmail: string | null;
    voidedAtIso: string | null;
    voidReason: string | null;
    correctsReadingId: string | null;
  }>;
}