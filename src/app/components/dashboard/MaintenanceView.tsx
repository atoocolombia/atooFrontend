import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Gauge,
  Info,
  Loader2,
  Wrench,
} from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import {
  fetchClientMaintenance,
  registerClientOdometer,
  type ClientMaintenanceDashboard,
  type MaintenanceVisitStatus,
} from '../../../lib/clientMaintenanceApi';

function formatKm(km: number): string {
  return `${km.toLocaleString('es-CO')} km`;
}

function formatDate(iso: string | null): string {
  if (!iso) return 'Sin fecha de referencia';
  return new Date(iso).toLocaleDateString('es-CO', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function visitStatusLabel(status: MaintenanceVisitStatus): string {
  switch (status) {
    case 'completed':
      return 'Hecho';
    case 'due':
      return 'Toca agendar';
    case 'upcoming':
      return 'Próximo';
    default:
      return 'Pendiente';
  }
}

function localDateInputValue(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

export function MaintenanceView() {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const card = isDark
    ? 'bg-[#0D1145]/80 border border-blue-600/25 rounded-2xl'
    : 'bg-white border border-gray-200 rounded-2xl shadow-sm';

  const [data, setData] = useState<ClientMaintenanceDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [odometerKm, setOdometerKm] = useState('');
  const [recordedAt, setRecordedAt] = useState(localDateInputValue());
  const [saving, setSaving] = useState(false);
  const [decreaseWarn, setDecreaseWarn] = useState<{
    previousKm: number;
    attemptedKm: number;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const maintenance = await fetchClientMaintenance();
      setData(maintenance);
      if (maintenance.latestOdometerKm != null) {
        setOdometerKm(String(maintenance.latestOdometerKm));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al cargar');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submitOdometer = async (confirmDecrease = false) => {
    const km = Number(odometerKm.replace(/\./g, '').replace(/,/g, ''));
    if (!Number.isFinite(km) || km < 0) {
      setError('Ingresa un kilometraje válido.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const maintenance = await registerClientOdometer({
        odometerKm: km,
        recordedAt: new Date(`${recordedAt}T12:00:00`).toISOString(),
        confirmDecrease,
      });
      setData(maintenance);
      setDecreaseWarn(null);
    } catch (e) {
      const err = e as Error & { code?: string; previousKm?: number; attemptedKm?: number };
      if (err.code === 'ODOMETER_DECREASE' && err.previousKm != null && err.attemptedKm != null) {
        setDecreaseWarn({ previousKm: err.previousKm, attemptedKm: err.attemptedKm });
      } else {
        setError(err.message ?? 'No se pudo guardar');
      }
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className={`w-8 h-8 animate-spin ${isDark ? 'text-blue-400' : 'text-blue-600'}`} />
      </div>
    );
  }

  if (!data) {
    return (
      <p className={isDark ? 'text-red-300' : 'text-red-600'}>{error ?? 'Sin datos'}</p>
    );
  }

  const next = data.next;
  const muted = isDark ? 'text-gray-400' : 'text-gray-500';
  const heading = isDark ? 'text-white' : 'text-gray-900';

  return (
    <div className="space-y-5 pb-32 max-w-3xl min-h-[50vh]">
      <div>
        <h1 className={`text-2xl font-bold ${heading}`}>Mantenimientos</h1>
        <p className={`text-sm mt-1 ${muted}`}>
          {data.vehicleName ?? 'Tu vehículo'} · plan orientativo
        </p>
      </div>

      <p
        className={`text-sm leading-relaxed flex gap-2 p-3 rounded-xl ${
          isDark ? 'bg-blue-950/40 text-blue-100' : 'bg-blue-50 text-blue-900'
        }`}
      >
        <Info className="w-5 h-5 shrink-0 mt-0.5" />
        {data.disclaimer}
      </p>

      {(data.needsDeliveryDate || data.needsOdometer) && (
        <div className={`${card} p-4 space-y-2`}>
          <p className={`font-medium ${heading}`}>Necesitamos tus datos</p>
          {data.needsDeliveryDate && (
            <p className={`text-sm ${muted}`}>
              Aún no tenemos la fecha de entrega de tu vehículo. El calendario se muestra por
              kilometraje; las fechas se activan cuando registremos la entrega.
            </p>
          )}
          {data.needsOdometer && (
            <p className={`text-sm ${muted}`}>
              Registra el kilometraje actual para calcular qué toca primero (km o fecha).
            </p>
          )}
        </div>
      )}

      <section className={`${card} p-4 sm:p-5 space-y-3`}>
        <div className="flex items-center gap-2">
          <Gauge className={isDark ? 'text-[#6B70F5]' : 'text-blue-600'} />
          <h2 className={`font-semibold ${heading}`}>Kilometraje actual</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <label className="block text-sm">
            <span className={muted}>Odómetro (km)</span>
            <input
              type="text"
              inputMode="numeric"
              value={odometerKm}
              onChange={(e) => setOdometerKm(e.target.value)}
              className={`mt-1 w-full rounded-lg border px-3 py-2.5 text-base ${
                isDark
                  ? 'bg-[#06071A] border-blue-600/30 text-white'
                  : 'bg-gray-50 border-gray-300 text-gray-900'
              }`}
              placeholder="Ej. 12450"
            />
          </label>
          <label className="block text-sm">
            <span className={muted}>Fecha del dato</span>
            <input
              type="date"
              value={recordedAt}
              onChange={(e) => setRecordedAt(e.target.value)}
              className={`mt-1 w-full rounded-lg border px-3 py-2.5 text-base ${
                isDark
                  ? 'bg-[#06071A] border-blue-600/30 text-white'
                  : 'bg-gray-50 border-gray-300 text-gray-900'
              }`}
            />
          </label>
          <button
            type="button"
            disabled={saving}
            onClick={() => void submitOdometer(false)}
            className="self-end h-[46px] px-4 rounded-lg bg-[#1A1FE8] text-white font-medium disabled:opacity-60"
          >
            {saving ? <Loader2 className="w-5 h-5 animate-spin mx-auto" /> : 'Guardar'}
          </button>
        </div>
        {data.latestOdometerRecordedAtIso && (
          <p className={`text-xs ${muted}`}>
            Último registro: {formatDate(data.latestOdometerRecordedAtIso)}
            {data.latestOdometerKm != null ? ` · ${formatKm(data.latestOdometerKm)}` : ''}
          </p>
        )}
        {decreaseWarn && (
          <div
            className={`rounded-lg p-3 text-sm flex gap-2 ${
              isDark ? 'bg-amber-950/50 text-amber-100' : 'bg-amber-50 text-amber-900'
            }`}
          >
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <div className="space-y-2">
              <p>
                El valor ({formatKm(decreaseWarn.attemptedKm)}) es menor al último registro (
                {formatKm(decreaseWarn.previousKm)}). ¿Corregimos el odómetro?
              </p>
              <button
                type="button"
                className="underline font-medium"
                onClick={() => void submitOdometer(true)}
              >
                Sí, guardar igual
              </button>
            </div>
          </div>
        )}
        {error && <p className="text-sm text-red-500">{error}</p>}
      </section>

      {next && (
        <section
          className={`${card} p-4 sm:p-5 border-l-4 ${
            next.overdue ? 'border-l-orange-500' : 'border-l-[#1A1FE8]'
          }`}
        >
          <p className={`text-xs uppercase tracking-wide ${muted}`}>Próximo mantenimiento</p>
          <h2 className={`text-lg font-semibold mt-1 ${heading}`}>{next.title}</h2>
          <p className={`text-sm mt-2 ${muted}`}>{next.action}</p>
          <ul className={`mt-3 space-y-1 text-sm ${heading}`}>
            {next.dueByKm != null && (
              <li>
                {next.kmRemaining != null && next.kmRemaining > 0
                  ? `Faltan ${formatKm(next.kmRemaining)} para ${formatKm(next.dueByKm)}`
                  : next.overdue
                    ? `Ya alcanzaste o superaste ${formatKm(next.dueByKm)}`
                    : `Kilometraje objetivo: ${formatKm(next.dueByKm)}`}
              </li>
            )}
            {next.dueByDateIso && (
              <li>
                {next.daysRemaining != null && next.daysRemaining > 0
                  ? `Faltan ${next.daysRemaining} días (hasta el ${formatDate(next.dueByDateIso)})`
                  : next.overdue
                    ? `La fecha orientativa ya pasó (${formatDate(next.dueByDateIso)})`
                    : `Fecha orientativa: ${formatDate(next.dueByDateIso)}`}
              </li>
            )}
            {next.trigger === 'either' && (
              <li className={`text-xs ${muted}`}>Aplica lo que ocurra primero: km o fecha.</li>
            )}
          </ul>
          {next.overdue && (
            <p className="mt-3 text-sm font-medium text-orange-500 flex items-center gap-1">
              <AlertTriangle className="w-4 h-4" />
              Ya toca agendar con el taller autorizado.
            </p>
          )}
        </section>
      )}

      <section className={`${card} p-4 sm:p-5`}>
        <div className="flex items-center gap-2 mb-3">
          <Calendar className={isDark ? 'text-[#6B70F5]' : 'text-blue-600'} />
          <h2 className={`font-semibold ${heading}`}>Calendario de visitas</h2>
        </div>
        <ul className="space-y-3">
          {data.visits.map((visit) => (
            <li
              key={visit.id}
              className={`rounded-xl p-3 ${
                isDark ? 'bg-[#06071A]/60' : 'bg-gray-50'
              }`}
            >
              <div className="flex justify-between gap-2 items-start">
                <div>
                  <p className={`font-medium text-sm ${heading}`}>{visit.title}</p>
                  <p className={`text-xs mt-1 ${muted}`}>{visit.summary}</p>
                </div>
                <span
                  className={`text-xs px-2 py-1 rounded-full shrink-0 ${
                    visit.status === 'completed'
                      ? 'bg-emerald-500/20 text-emerald-400'
                      : visit.status === 'due'
                        ? 'bg-orange-500/20 text-orange-400'
                        : 'bg-blue-500/15 text-blue-400'
                  }`}
                >
                  {visitStatusLabel(visit.status)}
                </span>
              </div>
              <p className={`text-xs mt-2 ${muted}`}>
                Objetivo: {formatKm(visit.targetKm)}
                {visit.targetDateIso ? ` · ${formatDate(visit.targetDateIso)}` : ''}
              </p>
              {visit.completedAtIso && (
                <p className="text-xs text-emerald-500 mt-1 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  Registrado: {formatDate(visit.completedAtIso)}
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className={`${card} p-4 sm:p-5`}>
        <div className="flex items-center gap-2 mb-3">
          <Wrench className={isDark ? 'text-[#6B70F5]' : 'text-blue-600'} />
          <h2 className={`font-semibold ${heading}`}>Detalle por componente</h2>
        </div>
        <ul className="space-y-4">
          {data.components.map((c) => (
            <li key={c.id} className="border-b border-gray-700/20 last:border-0 pb-3 last:pb-0">
              <p className={`font-medium text-sm ${heading}`}>{c.title}</p>
              <p className={`text-sm mt-1 ${muted}`}>{c.action}</p>
              <p className={`text-xs mt-2 ${isDark ? 'text-blue-200/80' : 'text-blue-800'}`}>
                {c.intervalLabel}
              </p>
              {c.intensiveNote && (
                <p className={`text-xs mt-1 ${muted}`}>Si trabajas con el carro: {c.intensiveNote}</p>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}