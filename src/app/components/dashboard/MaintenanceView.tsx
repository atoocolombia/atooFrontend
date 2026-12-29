import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Gauge,
  Info,
  ListOrdered,
  Loader2,
} from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import {
  fetchClientMaintenance,
  type ClientMaintenanceDashboard,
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

export function MaintenanceView() {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const card = isDark
    ? 'bg-[#0D1145]/80 border border-blue-600/25 rounded-2xl'
    : 'bg-white border border-gray-200 rounded-2xl shadow-sm';

  const [data, setData] = useState<ClientMaintenanceDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const maintenance = await fetchClientMaintenance();
      setData(maintenance);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al cargar');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className={`w-8 h-8 animate-spin ${isDark ? 'text-blue-400' : 'text-blue-600'}`} />
      </div>
    );
  }

  if (!data) {
    return <p className={isDark ? 'text-red-300' : 'text-red-600'}>{error ?? 'Sin datos'}</p>;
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

      <section className={`${card} p-4 sm:p-5`}>
        <div className="flex items-center gap-2 mb-2">
          <Gauge className={isDark ? 'text-[#6B70F5]' : 'text-blue-600'} />
          <h2 className={`font-semibold ${heading}`}>Último kilometraje</h2>
        </div>
        {data.latestOdometerKm != null ? (
          <p className={`text-lg font-medium ${heading}`}>
            {formatKm(data.latestOdometerKm)}
            {data.latestOdometerRecordedAtIso && (
              <span className={`text-sm font-normal ${muted}`}>
                {' '}
                · actualizado el {formatDate(data.latestOdometerRecordedAtIso)}
              </span>
            )}
          </p>
        ) : (
          <p className={`text-sm ${muted}`}>
            Aún no tenemos un kilometraje registrado. El equipo de atoo lo actualiza cada semana.
          </p>
        )}
        {data.needsOdometer && (
          <p className={`text-xs mt-2 ${muted}`}>
            Sin kilometraje reciente, el próximo mantenimiento se muestra por fecha orientativa.
          </p>
        )}
      </section>

      {data.needsDeliveryDate && (
        <div className={`${card} p-4`}>
          <p className={`text-sm ${muted}`}>
            Aún no tenemos la fecha de entrega; el calendario puede estar incompleto.
          </p>
        </div>
      )}

      {data.overdueVisits.length > 0 && (
        <section className={`${card} p-4 sm:p-5 border-l-4 border-l-orange-500`}>
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="text-orange-500 w-5 h-5" />
            <h2 className={`font-semibold ${heading}`}>Vencidos</h2>
          </div>
          <ul className="space-y-3">
            {data.overdueVisits.map((visit) => {
              const kmOver =
                data.latestOdometerKm != null && data.latestOdometerKm > visit.targetKm
                  ? data.latestOdometerKm - visit.targetKm
                  : null;
              return (
                <li
                  key={visit.id}
                  className={`rounded-xl p-3 ${isDark ? 'bg-orange-950/30' : 'bg-orange-50'}`}
                >
                  <p className={`font-medium text-sm ${heading}`}>{visit.title}</p>
                  <p className={`text-xs mt-1 ${muted}`}>{visit.summary}</p>
                  <p className={`text-xs mt-2 text-orange-600 dark:text-orange-400 font-medium`}>
                    Debió realizarse a {formatKm(visit.targetKm)}
                    {kmOver != null ? ` · llevas ${formatKm(kmOver)} de excedente` : ''}
                    {visit.targetDateIso ? ` · ${formatDate(visit.targetDateIso)}` : ''}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {next && (
        <section className={`${card} p-4 sm:p-5 border-l-4 border-l-[#1A1FE8]`}>
          <p className={`text-xs uppercase tracking-wide ${muted}`}>Se acerca</p>
          <h2 className={`text-lg font-semibold mt-1 ${heading}`}>{next.title}</h2>
          <p className={`text-sm mt-2 ${muted}`}>{next.action}</p>
          <ul className={`mt-3 space-y-1 text-sm ${heading}`}>
            {next.dueByKm != null && (
              <li>
                {next.kmRemaining != null && next.kmRemaining > 0
                  ? `Faltan ${formatKm(next.kmRemaining)} (objetivo ${formatKm(next.dueByKm)})`
                  : next.kmRemaining != null && next.kmRemaining < 0
                    ? `Te pasaste por ${formatKm(Math.abs(next.kmRemaining))} (objetivo ${formatKm(next.dueByKm)})`
                    : next.kmRemaining === 0
                      ? `Estás en el kilometraje objetivo (${formatKm(next.dueByKm)})`
                      : `Kilometraje objetivo: ${formatKm(next.dueByKm)}`}
              </li>
            )}
            {next.dueByDateIso && (
              <li>
                {next.daysRemaining != null && next.daysRemaining > 0
                  ? `Faltan ${next.daysRemaining} días (hasta el ${formatDate(next.dueByDateIso)})`
                  : next.daysRemaining != null && next.daysRemaining < 0
                    ? `La fecha pasó hace ${Math.abs(next.daysRemaining)} días (${formatDate(next.dueByDateIso)})`
                    : next.daysRemaining === 0
                      ? `La fecha orientativa es hoy (${formatDate(next.dueByDateIso)})`
                      : `Fecha orientativa: ${formatDate(next.dueByDateIso)}`}
              </li>
            )}
            {next.trigger === 'either' && (
              <li className={`text-xs ${muted}`}>Aplica lo que ocurra primero: km o fecha.</li>
            )}
          </ul>
        </section>
      )}

      <section className={`${card} p-4 sm:p-5`}>
        <div className="flex items-center gap-2 mb-3">
          <CheckCircle2 className={isDark ? 'text-emerald-400' : 'text-emerald-600'} />
          <h2 className={`font-semibold ${heading}`}>Ya hechos</h2>
        </div>
        {data.completedVisits.length === 0 ? (
          <p className={`text-sm ${muted}`}>
            Aquí aparecerán los mantenimientos que el taller confirme como realizados.
          </p>
        ) : (
          <ul className="space-y-3">
            {data.completedVisits.map((visit) => (
              <li
                key={visit.visitId}
                className={`rounded-xl p-3 ${isDark ? 'bg-[#06071A]/60' : 'bg-gray-50'}`}
              >
                <p className={`font-medium text-sm ${heading}`}>{visit.title}</p>
                <p className={`text-xs mt-1 ${muted}`}>{visit.summary}</p>
                <p className={`text-xs mt-2 ${heading}`}>
                  {formatDate(visit.performedAtIso)}
                  {visit.odometerKm != null ? ` · ${formatKm(visit.odometerKm)}` : ''}
                </p>
                {visit.notes && <p className={`text-xs mt-1 ${muted}`}>{visit.notes}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={`${card} p-4 sm:p-5`}>
        <div className="flex items-center gap-2 mb-3">
          <ListOrdered className={isDark ? 'text-[#6B70F5]' : 'text-blue-600'} />
          <h2 className={`font-semibold ${heading}`}>Los que faltan</h2>
        </div>
        {data.remainingVisits.length === 0 ? (
          <p className={`text-sm ${muted}`}>No hay visitas posteriores en el plan.</p>
        ) : (
          <ul className="space-y-3">
            {data.remainingVisits.map((visit, index) => (
              <li
                key={visit.id}
                className={`rounded-xl p-3 ${isDark ? 'bg-[#06071A]/60' : 'bg-gray-50'}`}
              >
                <div className="flex justify-between gap-2">
                  <p className={`font-medium text-sm ${heading}`}>{visit.title}</p>
                  <span className={`text-xs shrink-0 ${muted}`}>Paso {index + 1}</span>
                </div>
                <p className={`text-xs mt-1 ${muted}`}>{visit.summary}</p>
                <p className={`text-xs mt-2 ${muted}`}>
                  Objetivo: {formatKm(visit.targetKm)}
                  {visit.targetDateIso ? ` · ${formatDate(visit.targetDateIso)}` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {error && <p className="text-sm text-red-500">{error}</p>}
    </div>
  );
}