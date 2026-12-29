import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Gauge, Loader2, Save, Wrench } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import {
  fetchAnalystFleetOdometer,
  fetchOdometerHistory,
  registerAnalystMaintenanceDone,
  saveAnalystOdometerBatch,
  type AnalystFleetRow,
  type BatchOdometerResult,
} from '../../../lib/analystMaintenanceApi';

function parseKm(raw: string): number | null {
  const km = Number(raw.replace(/\./g, '').replace(/,/g, '').trim());
  return Number.isFinite(km) && km >= 0 ? km : null;
}

function formatKm(km: number | null): string {
  if (km == null) return '—';
  return `${km.toLocaleString('es-CO')} km`;
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('es-CO', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

type RowDraft = {
  newKm: string;
  rowError: string | null;
  correctsReadingId: string | null;
};

export function WeeklyOdometerMaintenanceView() {
  const { theme } = useTheme();
  const [weekLabel, setWeekLabel] = useState('');
  const [rows, setRows] = useState<AnalystFleetRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [saveSummary, setSaveSummary] = useState<string | null>(null);
  const [saveSummaryTone, setSaveSummaryTone] = useState<'success' | 'warn' | 'error' | null>(
    null,
  );
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, Awaited<ReturnType<typeof fetchOdometerHistory>>>>({});
  const [maintDraft, setMaintDraft] = useState<Record<string, { visitId: string; date: string; km: string; notes: string }>>({});

  const card =
    theme === 'dark'
      ? 'bg-white/5 border border-blue-600/20 text-white'
      : 'bg-white border border-gray-200 text-gray-900';
  const input =
    theme === 'dark'
      ? 'bg-white/5 border-blue-600/30 text-white'
      : 'bg-white border-gray-200 text-gray-900';

  const load = useCallback(async () => {
    setLoading(true);
    setGlobalError(null);
    try {
      const fleet = await fetchAnalystFleetOdometer();
      setWeekLabel(fleet.weekLabel);
      setRows(fleet.rows);
      setDrafts((prev) => {
        const next = { ...prev };
        for (const r of fleet.rows) {
          if (!next[r.userId]) next[r.userId] = { newKm: '', rowError: null, correctsReadingId: null };
        }
        return next;
      });
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : 'Error al cargar');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pendingCount = useMemo(
    () => rows.filter((r) => r.needsReadingThisWeek).length,
    [rows],
  );

  const toSave = useMemo(() => {
    return rows
      .map((r) => {
        const draft = drafts[r.userId];
        const km = draft ? parseKm(draft.newKm) : null;
        if (km == null || !draft?.newKm.trim()) return null;
        return {
          userId: r.userId,
          odometerKm: km,
          correctsReadingId: draft.correctsReadingId,
          voidReason: draft.correctsReadingId ? 'Corrección desde panel analista' : null,
        };
      })
      .filter(Boolean) as Array<{
      userId: string;
      odometerKm: number;
      correctsReadingId: string | null;
      voidReason: string | null;
    }>;
  }, [rows, drafts]);

  const applyBatchResults = (results: BatchOdometerResult[]) => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const res of results) {
        if (!res.userId) continue;
        if (res.ok) {
          next[res.userId] = { newKm: '', rowError: null, correctsReadingId: null };
        } else {
          const prevRow = next[res.userId] ?? { newKm: '', rowError: null, correctsReadingId: null };
          let msg = res.error ?? 'No se guardó';
          if (res.code === 'ODOMETER_DECREASE' && res.previousKm != null) {
            msg = `El km no puede ser menor a ${res.previousKm.toLocaleString('es-CO')} (último vigente).`;
          }
          next[res.userId] = { ...prevRow, rowError: msg };
        }
      }
      return next;
    });
  };

  const handleSaveBatch = async () => {
    if (!toSave.length) return;
    setSaving(true);
    setSaveSummary(null);
    setSaveSummaryTone(null);
    setGlobalError(null);
    try {
      const { results, okCount, total } = await saveAnalystOdometerBatch(toSave);
      applyBatchResults(results);
      setSaveSummary(`Guardados ${okCount} de ${total} kilometrajes.`);
      if (okCount === 0) setSaveSummaryTone('error');
      else if (okCount < total) setSaveSummaryTone('warn');
      else setSaveSummaryTone('success');
      await load();
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : 'Error al guardar');
    } finally {
      setSaving(false);
    }
  };

  const toggleHistory = async (userId: string) => {
    if (expandedUserId === userId) {
      setExpandedUserId(null);
      return;
    }
    setExpandedUserId(userId);
    if (!history[userId]) {
      const h = await fetchOdometerHistory(userId);
      setHistory((prev) => ({ ...prev, [userId]: h }));
    }
  };

  const startCorrection = (userId: string, readingId: string) => {
    setDrafts((prev) => ({
      ...prev,
      [userId]: {
        ...(prev[userId] ?? { newKm: '', rowError: null, correctsReadingId: null }),
        correctsReadingId: readingId,
        rowError: null,
      },
    }));
    setExpandedUserId(userId);
  };

  const submitMaintenance = async (row: AnalystFleetRow) => {
    const d = maintDraft[row.userId];
    if (!d?.visitId) return;
    try {
      const km = d.km.trim() ? parseKm(d.km) : row.latestOdometerKm;
      await registerAnalystMaintenanceDone({
        userId: row.userId,
        planItemKey: d.visitId,
        performedAt: new Date(`${d.date}T12:00:00`).toISOString(),
        odometerKm: km,
        notes: d.notes.trim() || null,
      });
      setMaintDraft((prev) => {
        const next = { ...prev };
        delete next[row.userId];
        return next;
      });
      await load();
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : 'No se registró el mantenimiento');
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-[#1A1FE8]" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Gauge className="w-7 h-7 text-[#1A1FE8]" />
          Kilometraje semanal y mantenimientos
        </h1>
        <p className="text-sm opacity-70 mt-1">
          Semana (Bogotá) desde {weekLabel} · {pendingCount} vehículo
          {pendingCount === 1 ? '' : 's'} sin lectura esta semana
        </p>
      </div>

      {globalError && (
        <p className="text-sm text-red-500 flex items-center gap-1">
          <AlertTriangle className="w-4 h-4" />
          {globalError}
        </p>
      )}
      {saveSummary && (
        <p
          className={`text-sm ${
            saveSummaryTone === 'error'
              ? 'text-red-600'
              : saveSummaryTone === 'warn'
                ? 'text-amber-700'
                : 'text-emerald-600'
          }`}
        >
          {saveSummary}
        </p>
      )}

      <div className={`${card} rounded-xl overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className={theme === 'dark' ? 'bg-white/5' : 'bg-gray-50'}>
              <tr>
                <th className="text-left p-3 font-medium">Cliente / vehículo</th>
                <th className="text-left p-3 font-medium">Placa</th>
                <th className="text-left p-3 font-medium">Último km</th>
                <th className="text-left p-3 font-medium">Km nuevo</th>
                <th className="text-left p-3 font-medium">Esta semana</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const draft = drafts[row.userId] ?? { newKm: '', rowError: null, correctsReadingId: null };
                const m = maintDraft[row.userId] ?? {
                  visitId: row.visitOptions[0]?.id ?? '',
                  date: new Date().toISOString().slice(0, 10),
                  km: '',
                  notes: '',
                };
                return (
                  <Fragment key={row.userId}>
                    <tr
                      className={`border-t ${theme === 'dark' ? 'border-white/10' : 'border-gray-100'} ${
                        row.needsReadingThisWeek ? (theme === 'dark' ? 'bg-amber-950/20' : 'bg-amber-50/80') : ''
                      }`}
                    >
                      <td className="p-3">
                        <p className="font-medium">{row.clientName}</p>
                        <p className="text-xs opacity-70">{row.vehicleName}</p>
                        <p className="text-xs opacity-50">{row.clientEmail}</p>
                      </td>
                      <td className="p-3">
                        <p className="text-sm">{row.plate ?? 'Sin placa'}</p>
                        {row.vin && (
                          <p className={`text-xs ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`}>
                            VIN: {row.vin}
                          </p>
                        )}
                      </td>
                      <td className="p-3">
                        {formatKm(row.latestOdometerKm)}
                        <p className="text-xs opacity-60">{formatDate(row.latestOdometerRecordedAtIso)}</p>
                      </td>
                      <td className="p-3 min-w-[120px]">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={draft.newKm}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [row.userId]: {
                                ...draft,
                                newKm: e.target.value,
                                rowError: null,
                              },
                            }))
                          }
                          placeholder={row.latestOdometerKm != null ? String(row.latestOdometerKm) : 'Km'}
                          className={`w-full rounded-lg border px-2 py-1.5 ${input}`}
                        />
                        {draft.correctsReadingId && (
                          <p className="text-xs text-amber-500 mt-1">Corrigiendo lectura anterior</p>
                        )}
                        {draft.rowError && (
                          <p className="text-xs text-red-500 mt-1">{draft.rowError}</p>
                        )}
                      </td>
                      <td className="p-3">
                        {row.needsReadingThisWeek ? (
                          <span className="text-amber-600 font-medium text-xs">Falta lectura</span>
                        ) : (
                          <span className="text-emerald-600 text-xs">Al día</span>
                        )}
                      </td>
                      <td className="p-3">
                        <button
                          type="button"
                          className={`text-xs font-medium underline ${
                            theme === 'dark'
                              ? 'text-sky-300 hover:text-sky-200'
                              : 'text-[#1A1FE8] hover:text-blue-700'
                          }`}
                          onClick={() => void toggleHistory(row.userId)}
                        >
                          {expandedUserId === row.userId ? 'Cerrar' : 'Historial / taller'}
                        </button>
                      </td>
                    </tr>
                    {expandedUserId === row.userId && (
                      <tr className={theme === 'dark' ? 'bg-black/20' : 'bg-gray-50'}>
                        <td colSpan={6} className="p-4 space-y-4">
                          <div>
                            <p className="text-xs font-semibold mb-2">Historial de lecturas</p>
                            <ul className="text-xs space-y-1 max-h-40 overflow-y-auto">
                              {(history[row.userId] ?? []).map((h) => (
                                <li key={h.id} className="flex flex-wrap gap-2 items-center">
                                  <span>
                                    {formatKm(h.odometerKm)} · {formatDate(h.recordedAtIso)}
                                    {h.registeredByEmail ? ` · ${h.registeredByEmail}` : ''}
                                  </span>
                                  {h.voidedAtIso && (
                                    <span className="text-red-500">Anulada: {h.voidReason}</span>
                                  )}
                                  {!h.voidedAtIso && (
                                    <button
                                      type="button"
                                      className={`underline font-medium ${
                                        theme === 'dark'
                                          ? 'text-sky-300 hover:text-sky-200'
                                          : 'text-[#1A1FE8]'
                                      }`}
                                      onClick={() => startCorrection(row.userId, h.id)}
                                    >
                                      Corregir
                                    </button>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                          {row.visitOptions.length > 0 && (
                            <div className="border-t pt-3 border-gray-500/20">
                              <p className="text-xs font-semibold mb-2 flex items-center gap-1">
                                <Wrench className="w-3 h-3" />
                                Marcar mantenimiento hecho
                              </p>
                              <div className="flex flex-wrap gap-2 items-end">
                                <label className="text-xs">
                                  Visita
                                  <select
                                    className={`block mt-1 rounded border px-2 py-1 ${input}`}
                                    value={m.visitId}
                                    onChange={(e) =>
                                      setMaintDraft((prev) => ({
                                        ...prev,
                                        [row.userId]: { ...m, visitId: e.target.value },
                                      }))
                                    }
                                  >
                                    {row.visitOptions.map((v) => (
                                      <option key={v.id} value={v.id}>
                                        {v.title}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <label className="text-xs">
                                  Fecha
                                  <input
                                    type="date"
                                    className={`block mt-1 rounded border px-2 py-1 ${input}`}
                                    value={m.date}
                                    onChange={(e) =>
                                      setMaintDraft((prev) => ({
                                        ...prev,
                                        [row.userId]: { ...m, date: e.target.value },
                                      }))
                                    }
                                  />
                                </label>
                                <label className="text-xs">
                                  Km (opcional)
                                  <input
                                    type="text"
                                    className={`block mt-1 rounded border px-2 py-1 w-24 ${input}`}
                                    value={m.km}
                                    onChange={(e) =>
                                      setMaintDraft((prev) => ({
                                        ...prev,
                                        [row.userId]: { ...m, km: e.target.value },
                                      }))
                                    }
                                  />
                                </label>
                                <label className="text-xs flex-1 min-w-[140px]">
                                  Nota
                                  <input
                                    type="text"
                                    className={`block mt-1 rounded border px-2 py-1 w-full ${input}`}
                                    value={m.notes}
                                    onChange={(e) =>
                                      setMaintDraft((prev) => ({
                                        ...prev,
                                        [row.userId]: { ...m, notes: e.target.value },
                                      }))
                                    }
                                  />
                                </label>
                                <button
                                  type="button"
                                  className="px-3 py-1.5 rounded-lg bg-[#1A1FE8] text-white text-xs font-medium"
                                  onClick={() => void submitMaintenance(row)}
                                >
                                  Registrar
                                </button>
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <button
        type="button"
        disabled={saving || toSave.length === 0}
        onClick={() => void handleSaveBatch()}
        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#1A1FE8] text-white font-medium disabled:opacity-50"
      >
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
        Guardar {toSave.length || ''} kilometraje{toSave.length === 1 ? '' : 's'}
      </button>
    </div>
  );
}