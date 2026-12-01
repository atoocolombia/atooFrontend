import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AlertCircle, Calendar, Loader2, Wallet } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import {
  formatCop,
  formatPaymentDate,
  reconcileWalletWompiPayments,
  type WalletAccount,
} from '../../../lib/walletApi';
import { createWalletWompiSession } from '../../../lib/wompiApi';
import { WompiWidgetCheckout } from './WompiWidgetCheckout';
import type { WompiWidgetSession } from '../../../lib/wompiApi';

type ReloadOpts = { silent?: boolean };

type Props = {
  account: WalletAccount;
  onReload: (opts?: ReloadOpts) => void | Promise<void>;
  loadError?: string | null;
  refreshing?: boolean;
};

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    OPEN: 'Pendiente',
    PARTIAL: 'Abono parcial',
    PAID: 'Pagada',
    OVERDUE: 'Vencida',
    VOID: 'Anulada',
  };
  return map[status] ?? status;
}

function pendingWompiIntents(account: WalletAccount) {
  return (
    account.recentWompiIntents?.filter(
      (i) => !i.walletApplied && (i.status === 'PENDING' || i.status === 'VOIDED'),
    ) ?? []
  );
}

export function WalletCarteraPaymentsView({ account, onReload, loadError, refreshing }: Props) {
  const { theme } = useTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const [partialCop, setPartialCop] = useState('');
  const [wompiSession, setWompiSession] = useState<WompiWidgetSession | null>(null);
  const [wompiError, setWompiError] = useState<string | null>(null);
  const [wompiLoading, setWompiLoading] = useState(false);

  const canPayWompi = account.wompiEnabled && account.totalPendingCop > 0;

  const handledWompiReturn = useRef(false);
  const [wompiPollUntilMs, setWompiPollUntilMs] = useState(0);
  const pendingWompi = pendingWompiIntents(account);
  const wompiPollActive = wompiPollUntilMs > Date.now() || pendingWompi.length > 0;

  useEffect(() => {
    const isReturn = searchParams.get('wompi') === 'return';
    if (!isReturn) {
      handledWompiReturn.current = false;
      return;
    }
    if (handledWompiReturn.current) return;
    handledWompiReturn.current = true;
    setWompiPollUntilMs(Date.now() + 120_000);
    void onReload();
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('wompi');
        return next;
      },
      { replace: true },
    );
  }, [searchParams, onReload, setSearchParams]);

  useEffect(() => {
    if (!wompiPollActive) return;

    const tick = () => {
      if (Date.now() > wompiPollUntilMs && pendingWompiIntents(account).length === 0) {
        setWompiPollUntilMs(0);
        return;
      }
      void (async () => {
        try {
          await reconcileWalletWompiPayments();
        } catch {
          /* sin llave privada o error puntual: seguimos recargando la cuenta */
        }
        await onReload({ silent: true });
      })();
    };

    void tick();
    const id = window.setInterval(tick, 4000);
    return () => window.clearInterval(id);
  }, [wompiPollActive, wompiPollUntilMs, onReload, account]);

  const parsePartialAmount = (): number | null => {
    const raw = partialCop.trim();
    if (raw === '') return null;
    const amount = Number(raw.replace(/\D/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) return null;
    return amount;
  };

  const startWompiCheckout = async (useTotal: boolean) => {
    if (!canPayWompi) return;
    setWompiLoading(true);
    setWompiError(null);
    setWompiSession(null);
    try {
      let amount: number | undefined;
      if (!useTotal) {
        const parsed = parsePartialAmount();
        if (parsed === null) {
          setWompiError('Escribe un monto válido en el campo (solo números).');
          return;
        }
        if (parsed > account.totalPendingCop) {
          setWompiError(`El monto no puede superar ${formatCop(account.totalPendingCop)}.`);
          return;
        }
        amount = parsed;
      }
      const session = await createWalletWompiSession(amount);
      setWompiSession(session);
    } catch (err) {
      setWompiError(err instanceof Error ? err.message : 'No se pudo preparar Wompi');
    } finally {
      setWompiLoading(false);
    }
  };

  const muted = theme === 'dark' ? 'text-gray-400' : 'text-gray-600';

  return (
    <div className="space-y-6">
      <div>
        <h1 className={`text-3xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>Pagos</h1>
        <p className={`mt-2 ${muted}`}>
          Cartera semanal — mismo saldo que ve Administración y Cartera (abonos FIFO)
        </p>
        {loadError && <p className="text-sm text-red-500 mt-2">{loadError}</p>}
        {refreshing && (
          <p className="text-sm text-blue-600 mt-2 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            Actualizando saldo…
          </p>
        )}
      </div>

      <div className="bg-gradient-to-br from-indigo-600 to-blue-700 rounded-3xl shadow-2xl p-8 text-white">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <Wallet className="w-10 h-10 opacity-90" />
            <div>
              <p className="text-blue-100 text-sm">Saldo total pendiente</p>
              <p className="text-4xl font-bold">{formatCop(account.totalPendingCop)}</p>
              <p className="text-blue-100 mt-1">
                {account.contract.vehiclePlate} · {account.contract.vehicleCategory}
              </p>
            </div>
          </div>
          {account.wompiSandbox && (
            <span className="bg-amber-400/90 text-amber-950 text-xs font-bold px-3 py-1 rounded-full">
              Wompi sandbox
            </span>
          )}
        </div>
        {account.overdueInvoicesCount > 0 && (
          <p className="mt-4 text-amber-200 text-sm">
            Tienes {account.overdueInvoicesCount} semana(s) vencida(s). Regulariza tu pago antes del viernes 11:55 p.m.
          </p>
        )}
      </div>

      <div
        className={`rounded-2xl shadow-lg p-8 border ${theme === 'dark' ? 'bg-[#0D0F2E]/50 border-blue-600/20' : 'bg-white border-gray-100'}`}
      >
        <h3 className={`text-xl font-bold mb-4 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
          Obligaciones abiertas
        </h3>
        <div className="space-y-3">
          {account.invoices.length === 0 ? (
            <p className={`text-center py-6 ${muted}`}>No hay obligaciones pendientes. ¡Estás al día!</p>
          ) : (
            account.invoices.map((inv) => (
              <div
                key={inv.id}
                className={`p-4 rounded-xl ${theme === 'dark' ? 'bg-white/5' : 'bg-gray-50'}`}
              >
                <div className="flex flex-wrap justify-between gap-2">
                  <div>
                    <p className={`font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                      Semana {inv.servicePeriodLabel}
                    </p>
                    <p className={`text-sm ${muted}`}>
                      {inv.lines.map((l) => l.label).join(' · ')}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold">{formatCop(inv.pendingCop)}</p>
                    <span
                      className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                        inv.status === 'OVERDUE'
                          ? 'bg-red-100 text-red-800'
                          : inv.status === 'PARTIAL'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-blue-100 text-blue-800'
                      }`}
                    >
                      {statusLabel(inv.status)}
                    </span>
                  </div>
                </div>
                <p className={`text-xs mt-2 flex items-center gap-1 ${muted}`}>
                  <Calendar className="w-3.5 h-3.5" />
                  Vence{' '}
                  {new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' }).format(
                    new Date(inv.paymentDueAt),
                  )}
                </p>
              </div>
            ))
          )}
        </div>
      </div>

      {canPayWompi && (
        <div
          className={`rounded-2xl shadow-lg p-8 border ${theme === 'dark' ? 'bg-[#0D0F2E]/50 border-blue-600/20' : 'bg-white border-gray-100'}`}
        >
          <h3 className={`text-xl font-bold mb-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
            Pagar con Wompi
          </h3>
          <p className={`text-sm mb-4 ${muted}`}>
            Puedes pagar el total pendiente o un abono. El sistema aplica el dinero a las semanas más antiguas primero.
          </p>
          <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-200' : 'text-gray-700'}`}>
            Monto del abono (opcional)
          </label>
          <input
            type="text"
            inputMode="numeric"
            placeholder="Ej. 25000 — déjalo vacío para pagar todo el saldo"
            value={partialCop}
            onChange={(e) => {
              setPartialCop(e.target.value);
              setWompiSession(null);
              setWompiError(null);
            }}
            className={`w-full max-w-sm px-4 py-3 rounded-xl border mb-3 ${
              theme === 'dark' ? 'bg-white/5 border-blue-600/30 text-white' : 'border-gray-200'
            }`}
          />
          <div className="flex flex-wrap gap-3 mb-4">
            <button
              type="button"
              disabled={wompiLoading}
              onClick={() => void startWompiCheckout(true)}
              className="px-5 py-2.5 rounded-xl bg-[#1A1FE8] text-white font-semibold text-sm disabled:opacity-60"
            >
              Pagar saldo total ({formatCop(account.totalPendingCop)})
            </button>
            <button
              type="button"
              disabled={wompiLoading}
              onClick={() => void startWompiCheckout(false)}
              className={`px-5 py-2.5 rounded-xl border font-semibold text-sm disabled:opacity-60 ${
                theme === 'dark' ? 'border-blue-500/40 text-white' : 'border-gray-300 text-gray-800'
              }`}
            >
              Pagar monto indicado
            </button>
          </div>
          {wompiError && <p className="text-sm text-red-500 mb-4">{wompiError}</p>}
          {pendingWompi.length > 0 && (
            <div className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-4 mb-4 space-y-2">
              <p className="font-medium flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Confirmando {pendingWompi.length} pago(s) con Wompi…
              </p>
              <ul className="list-disc pl-5 text-emerald-800">
                {pendingWompi.map((i) => (
                  <li key={i.reference}>
                    {formatCop(i.amountCop)}
                    {i.status === 'VOIDED'
                      ? ' — pago de una sesión anterior; lo confirmamos si Wompi lo aprobó.'
                      : ' — confirmación en curso.'}
                  </li>
                ))}
              </ul>
              <p className="text-emerald-800/80 text-xs">
                Si hiciste varios pagos seguidos, al abrir un nuevo checkout solo el último queda como “activo” en
                pantalla; los anteriores igual se registran cuando el servidor recibe la confirmación.
              </p>
              <p className="text-emerald-800/80 text-xs">
                Si pasan más de 2 minutos y el saldo no cambia, el servidor puede no estar recibiendo el webhook de
                Wompi (revisar secreto de eventos en Railway). Contacta soporte con la hora del pago.
              </p>
            </div>
          )}
          {wompiPollActive && pendingWompi.length === 0 && (
            <p className="text-sm text-emerald-600 mb-4 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Buscando confirmación de tu pago en el servidor (hasta 2 minutos)…
            </p>
          )}
          {wompiLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="w-8 h-8 animate-spin text-[#1A1FE8]" />
            </div>
          ) : wompiSession ? (
            <WompiWidgetCheckout session={wompiSession} />
          ) : (
            <p className={`text-sm ${muted}`}>
              Elige un monto y pulsa un botón; después aparecerá el botón oficial de Wompi.
            </p>
          )}
        </div>
      )}

      {!account.wompiEnabled && account.totalPendingCop > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-900 text-sm">
          Wompi no está configurado en este servidor. Paga por transferencia; Cartera registrará tu abono.
        </div>
      )}

      <div
        className={`rounded-2xl shadow-lg p-8 border ${theme === 'dark' ? 'bg-[#0D0F2E]/50 border-blue-600/20' : 'bg-white border-gray-100'}`}
      >
        <h3 className={`text-xl font-bold mb-4 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
          Abonos recientes
        </h3>
        {account.recentPayments.length === 0 ? (
          <p className={`text-center py-6 ${muted}`}>Aún no hay abonos registrados.</p>
        ) : (
          <div className="space-y-3">
            {account.recentPayments.map((p) => (
              <div
                key={p.id}
                className={`p-4 rounded-xl ${theme === 'dark' ? 'bg-white/5' : 'bg-gray-50'}`}
              >
                <div className="flex justify-between gap-2">
                  <span className={`font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {formatCop(p.amountCop)}
                  </span>
                  <span className={`text-sm ${muted}`}>{formatPaymentDate(p.paidAt)}</span>
                </div>
                <p className={`text-sm ${muted} mt-1`}>
                  {p.paymentMethod ?? p.source}
                  {p.allocations.length > 0 &&
                    ` · aplicado a: ${p.allocations.map((a) => `${a.servicePeriodLabel} (${formatCop(a.amountCop)})`).join(', ')}`}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-blue-50 border border-blue-200 rounded-xl p-6">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-6 h-6 text-blue-600 flex-shrink-0" />
          <p className="text-sm text-blue-800">
            Los pagos con Wompi se confirman por el servidor. Si acabas de pagar y no ves el movimiento, espera unos
            segundos y recarga; si persiste, contacta soporte.
          </p>
        </div>
      </div>
    </div>
  );
}