import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Calendar,
  CheckCircle,
  ChevronRight,
  Clock,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';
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
      (i) => !i.walletApplied && (i.status === 'PENDING' || i.status === 'VOIDED' || i.status === 'APPROVED'),
    ) ?? []
  );
}

type RegisterRow =
  | {
      key: string;
      sortAt: string;
      kind: 'registered';
      amountCop: number;
      paidAt: string;
      paymentMethod: string | null;
      source: string;
      detail: string | null;
    }
  | {
      key: string;
      sortAt: string;
      kind: 'pending';
      amountCop: number;
      createdAt: string;
      reference: string;
    }
  | {
      key: string;
      sortAt: string;
      kind: 'failed';
      amountCop: number;
      createdAt: string;
      status: string;
    };

function buildPaymentRegister(account: WalletAccount): RegisterRow[] {
  const rows: RegisterRow[] = [];

  for (const p of account.recentPayments) {
    const detail =
      p.allocations.length > 0
        ? `Aplicado a: ${p.allocations.map((a) => `${a.servicePeriodLabel} (${formatCop(a.amountCop)})`).join(', ')}`
        : null;
    rows.push({
      key: `pay-${p.id}`,
      sortAt: p.paidAt,
      kind: 'registered',
      amountCop: p.amountCop,
      paidAt: p.paidAt,
      paymentMethod: p.paymentMethod,
      source: p.source,
      detail,
    });
  }

  for (const i of account.recentWompiIntents ?? []) {
    if (i.walletApplied) continue;
    if (i.status === 'DECLINED' || i.status === 'ERROR') {
      rows.push({
        key: `wompi-fail-${i.reference}`,
        sortAt: i.createdAt,
        kind: 'failed',
        amountCop: i.amountCop,
        createdAt: i.createdAt,
        status: i.status,
      });
      continue;
    }
    rows.push({
      key: `wompi-pend-${i.reference}`,
      sortAt: i.createdAt,
      kind: 'pending',
      amountCop: i.amountCop,
      createdAt: i.createdAt,
      reference: i.reference,
    });
  }

  rows.sort((a, b) => new Date(b.sortAt).getTime() - new Date(a.sortAt).getTime());
  return rows;
}

function movementStatusDot(kind: RegisterRow['kind']): string {
  if (kind === 'registered') return 'bg-emerald-500';
  if (kind === 'pending') return 'bg-amber-400';
  return 'bg-red-400';
}

export function WalletCarteraPaymentsView({ account, onReload, loadError, refreshing }: Props) {
  const { theme } = useTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const [partialCop, setPartialCop] = useState('');
  const [wompiSession, setWompiSession] = useState<WompiWidgetSession | null>(null);
  const [wompiError, setWompiError] = useState<string | null>(null);
  const [wompiLoading, setWompiLoading] = useState(false);
  const [reconcileStatus, setReconcileStatus] = useState<string | null>(null);
  const [reconcileBusy, setReconcileBusy] = useState(false);
  const [showPaySheet, setShowPaySheet] = useState(false);
  const [showWeeks, setShowWeeks] = useState(false);
  const [showReconcileHelp, setShowReconcileHelp] = useState(false);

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
          const { reconcile } = await reconcileWalletWompiPayments();
          if (reconcile.fulfilled > 0) {
            setReconcileStatus(`Se registraron ${reconcile.fulfilled} pago(s) confirmados en Wompi.`);
          } else if (reconcile.errors.length > 0 && reconcile.scanned > 0) {
            setReconcileStatus(reconcile.errors[0] ?? null);
          }
        } catch {
          /* sin llave privada o error puntual: seguimos recargando la cuenta */
        }
        await onReload({ silent: true });
      })();
    };

    void tick();
    const id = window.setInterval(tick, 15_000);
    return () => window.clearInterval(id);
  }, [wompiPollActive, wompiPollUntilMs, onReload, account]);

  const parsePartialAmount = (): number | null => {
    const raw = partialCop.trim();
    if (raw === '') return null;
    const amount = Number(raw.replace(/\D/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) return null;
    return amount;
  };

  const runManualReconcile = async () => {
    setReconcileBusy(true);
    setReconcileStatus(null);
    try {
      const { reconcile } = await reconcileWalletWompiPayments();
      if (reconcile.fulfilled > 0) {
        setReconcileStatus(`Listo: ${reconcile.fulfilled} pago(s) pasaron a registrado.`);
      } else if (!reconcile.privateApiConfigured) {
        setReconcileStatus('El servidor aún no puede sincronizar con Wompi. Intenta en unos minutos o contacta soporte.');
      } else if (reconcile.errors.length > 0) {
        setReconcileStatus(reconcile.errors.slice(0, 2).join(' · '));
      } else if (reconcile.pendingExternal > 0) {
        setReconcileStatus('Wompi aún procesa el pago. Intenta de nuevo en unos segundos.');
      } else {
        setReconcileStatus('No hubo cambios: confirma en el panel Wompi que el pago esté APPROVED.');
      }
      await onReload({ silent: true });
    } catch (err) {
      setReconcileStatus(err instanceof Error ? err.message : 'No se pudo consultar Wompi');
    } finally {
      setReconcileBusy(false);
    }
  };

  const startWompiCheckout = async (useTotal: boolean, amountOverride?: number) => {
    if (!canPayWompi) return;
    setWompiLoading(true);
    setWompiError(null);
    setWompiSession(null);
    try {
      let amount: number | undefined;
      if (!useTotal) {
        const parsed = amountOverride ?? parsePartialAmount();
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
      setShowPaySheet(true);
    } catch (err) {
      setWompiError(err instanceof Error ? err.message : 'No se pudo preparar Wompi');
    } finally {
      setWompiLoading(false);
    }
  };

  const muted = theme === 'dark' ? 'text-gray-400' : 'text-gray-600';
  const card = theme === 'dark' ? 'bg-[#0D0F2E]/80 border-blue-600/20' : 'bg-white border-gray-100';
  const registerRows = buildPaymentRegister(account);
  const pendingCount = registerRows.filter((r) => r.kind === 'pending').length;

  const quickAmounts = useMemo(() => {
    const total = account.totalPendingCop;
    if (total <= 0) return [];
    const candidates = [10_000, 25_000, 50_000, 100_000, total].filter((n) => n > 0 && n <= total);
    return [...new Set(candidates)].sort((a, b) => a - b);
  }, [account.totalPendingCop]);

  const payAmountCop = useMemo(() => {
    const parsed = parsePartialAmount();
    return parsed ?? account.totalPendingCop;
  }, [partialCop, account.totalPendingCop]);

  const openPayFlow = () => {
    setShowPaySheet(true);
    setWompiSession(null);
    setWompiError(null);
  };

  const payWithAmount = (cop: number | 'total') => {
    if (cop === 'total') {
      setPartialCop('');
      void startWompiCheckout(true);
      return;
    }
    setPartialCop(String(cop));
    void startWompiCheckout(false, cop);
  };

  const stickyPayVisible = canPayWompi && !wompiSession && !showPaySheet;

  return (
    <div className={`max-w-lg mx-auto space-y-4 pb-28 md:pb-8 lg:max-w-none lg:space-y-6`}>
      <h1 className="sr-only">Pagos</h1>

      {/* Cabecera móvil */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className={`text-xs font-medium uppercase tracking-wide ${muted}`}>Tu vehículo</p>
          <p className={`text-sm font-semibold truncate ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
            {account.contract.vehiclePlate} · {account.contract.vehicleCategory}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {account.wompiSandbox && (
            <span className="text-[10px] font-bold uppercase px-2 py-1 rounded-full bg-amber-100 text-amber-900">
              Prueba
            </span>
          )}
          <button
            type="button"
            aria-label="Actualizar saldo"
            disabled={refreshing}
            onClick={() => void onReload()}
            className={`p-2.5 rounded-full border ${card} disabled:opacity-50`}
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loadError && <p className="text-sm text-red-500">{loadError}</p>}

      {/* Tarjeta saldo — estilo “credit card home” */}
      <section
        className={`relative overflow-hidden rounded-[1.75rem] p-6 sm:p-8 text-white shadow-xl ${
          account.overdueInvoicesCount > 0
            ? 'bg-gradient-to-br from-rose-700 via-rose-800 to-[#0D1145]'
            : 'bg-gradient-to-br from-[#1A1FE8] via-indigo-700 to-[#0a0d3a]'
        }`}
      >
        <div className="absolute -right-8 -top-8 w-40 h-40 rounded-full bg-white/10 blur-2xl" />
        <p className="text-sm text-white/80">Debes hoy</p>
        <p className="mt-1 text-4xl sm:text-5xl font-bold tracking-tight tabular-nums">
          {formatCop(account.totalPendingCop)}
        </p>
        <p className="mt-3 text-sm text-white/75">
          {account.invoices.length === 0
            ? 'Estás al día con tu cartera semanal.'
            : `${account.invoices.length} semana(s) por cubrir · abonos a las más antiguas primero`}
        </p>
        {account.overdueInvoicesCount > 0 && (
          <p className="mt-3 text-sm font-medium text-amber-200">
            {account.overdueInvoicesCount} semana(s) vencida(s). Paga antes del viernes 11:55 p.m.
          </p>
        )}
        {canPayWompi && (
          <button
            type="button"
            onClick={openPayFlow}
            className="mt-6 w-full py-3.5 rounded-2xl bg-white text-[#1A1FE8] font-bold text-base shadow-lg active:scale-[0.98] transition-transform md:hidden"
          >
            Pagar ahora
          </button>
        )}
      </section>

      {/* Movimientos */}
      <section className={`rounded-2xl border p-4 sm:p-5 ${card}`}>
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className={`text-base font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
            Movimientos
          </h2>
          {pendingCount > 0 && (
            <span className="text-xs font-semibold text-amber-800 bg-amber-50 px-2.5 py-1 rounded-full">
              {pendingCount} en proceso
            </span>
          )}
        </div>

        {reconcileStatus && (
          <p className="text-sm text-blue-800 bg-blue-50 border border-blue-100 rounded-xl px-3 py-2 mb-3">
            {reconcileStatus}
          </p>
        )}

        {registerRows.length === 0 ? (
          <p className={`text-center py-10 text-sm ${muted}`}>Aún no hay movimientos.</p>
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-white/10">
            {registerRows.map((row) => (
              <li key={row.key} className="flex items-center gap-3 py-3.5 first:pt-0">
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${movementStatusDot(row.kind)}`} />
                <div className="flex-1 min-w-0">
                  <p className={`font-semibold tabular-nums ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {row.kind === 'registered' ? '+' : ''}
                    {formatCop(row.amountCop)}
                  </p>
                  <p className={`text-xs truncate ${muted}`}>
                    {row.kind === 'registered' &&
                      `${formatPaymentDate(row.paidAt)} · ${row.paymentMethod ?? row.source}`}
                    {row.kind === 'pending' &&
                      (wompiPollActive ? 'Confirmando con Wompi…' : `En proceso · ${formatPaymentDate(row.createdAt)}`)}
                    {row.kind === 'failed' && `No aplicado · ${formatPaymentDate(row.createdAt)}`}
                  </p>
                </div>
                {row.kind === 'registered' && <CheckCircle className="w-5 h-5 text-emerald-500 shrink-0" />}
                {row.kind === 'pending' && (
                  <Clock className={`w-5 h-5 shrink-0 ${wompiPollActive ? 'text-amber-500 animate-pulse' : 'text-amber-500'}`} />
                )}
                {row.kind === 'failed' && <XCircle className="w-5 h-5 text-red-400 shrink-0" />}
              </li>
            ))}
          </ul>
        )}

        {pendingCount > 0 && (
          <div className="mt-3 pt-3 border-t border-gray-100 dark:border-white/10">
            <button
              type="button"
              className={`text-sm font-medium text-[#1A1FE8] ${reconcileBusy ? 'opacity-60' : ''}`}
              disabled={reconcileBusy}
              onClick={() => void runManualReconcile()}
            >
              {reconcileBusy ? 'Actualizando…' : 'Actualizar estado del pago'}
            </button>
            <button
              type="button"
              className={`block mt-1 text-xs ${muted}`}
              onClick={() => setShowReconcileHelp((v) => !v)}
            >
              {showReconcileHelp ? 'Ocultar ayuda' : '¿Pagaste y no se refleja?'}
            </button>
            {showReconcileHelp && (
              <p className={`mt-2 text-xs leading-relaxed ${muted}`}>
                Si Wompi ya aprobó el pago, puede tardar unos segundos. Toca «Actualizar estado». Si sigue igual,
                contacta soporte con la hora del pago.
              </p>
            )}
          </div>
        )}
      </section>

      {/* Semanas — acordeón en móvil */}
      <section className={`rounded-2xl border overflow-hidden ${card}`}>
        <button
          type="button"
          className="w-full flex items-center justify-between gap-2 p-4 sm:p-5 text-left"
          onClick={() => setShowWeeks((v) => !v)}
        >
          <div>
            <span className={`block text-base font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              Detalle por semana
            </span>
            <span className={`text-xs ${muted}`}>
              {account.invoices.length === 0 ? 'Sin obligaciones abiertas' : `${account.invoices.length} pendiente(s)`}
            </span>
          </div>
          <ChevronRight className={`w-5 h-5 shrink-0 transition-transform ${showWeeks ? 'rotate-90' : ''} ${muted}`} />
        </button>
        {showWeeks && (
          <div className="px-4 pb-4 sm:px-5 sm:pb-5 space-y-2 border-t border-gray-100 dark:border-white/10 pt-3">
            {account.invoices.length === 0 ? (
              <p className={`text-sm text-center py-4 ${muted}`}>¡Estás al día!</p>
            ) : (
              account.invoices.map((inv) => (
                <div
                  key={inv.id}
                  className={`flex items-center justify-between gap-3 p-3 rounded-xl ${
                    theme === 'dark' ? 'bg-white/5' : 'bg-gray-50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className={`text-sm font-semibold truncate ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                      {inv.servicePeriodLabel}
                    </p>
                    <p className={`text-xs flex items-center gap-1 ${muted}`}>
                      <Calendar className="w-3 h-3" />
                      Vence{' '}
                      {new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'short' }).format(
                        new Date(inv.paymentDueAt),
                      )}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-bold text-sm tabular-nums">{formatCop(inv.pendingCop)}</p>
                    <span
                      className={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full ${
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
              ))
            )}
          </div>
        )}
      </section>

      {/* Panel pagar — desktop siempre visible; móvil como sheet */}
      {canPayWompi && (
        <section className={`rounded-2xl border p-4 sm:p-6 ${card} hidden md:block`}>
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className={`text-base font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              Elegir monto
            </h2>
            <button
              type="button"
              className={`md:hidden text-sm ${muted}`}
              onClick={() => {
                setShowPaySheet(false);
                setWompiSession(null);
              }}
            >
              Cerrar
            </button>
          </div>

          <p className={`text-xs mb-4 ${muted}`}>Toca un monto o escribe otro. Luego confirma con Wompi.</p>

          <div className="flex flex-wrap gap-2 mb-4">
            {quickAmounts.map((amount) => (
              <button
                key={amount}
                type="button"
                disabled={wompiLoading}
                onClick={() => payWithAmount(amount === account.totalPendingCop ? 'total' : amount)}
                className={`px-4 py-2.5 rounded-full text-sm font-semibold border transition-colors ${
                  partialCop === String(amount) || (amount === account.totalPendingCop && partialCop === '')
                    ? 'bg-[#1A1FE8] text-white border-[#1A1FE8]'
                    : theme === 'dark'
                      ? 'border-white/20 text-white'
                      : 'border-gray-200 text-gray-800 bg-gray-50'
                }`}
              >
                {amount === account.totalPendingCop ? `Total ${formatCop(amount)}` : formatCop(amount)}
              </button>
            ))}
          </div>

          <input
            type="text"
            inputMode="numeric"
            placeholder="Otro monto en COP"
            value={partialCop}
            onChange={(e) => {
              setPartialCop(e.target.value);
              setWompiSession(null);
              setWompiError(null);
            }}
            className={`w-full px-4 py-3.5 rounded-2xl border text-base mb-3 ${
              theme === 'dark' ? 'bg-white/5 border-blue-600/30 text-white' : 'border-gray-200 bg-white'
            }`}
          />

          <button
            type="button"
            disabled={wompiLoading}
            onClick={() => void startWompiCheckout(partialCop.trim() === '')}
            className="hidden md:flex w-full py-3.5 rounded-2xl bg-[#1A1FE8] text-white font-bold justify-center disabled:opacity-60"
          >
            {wompiLoading ? 'Preparando…' : `Continuar con Wompi · ${formatCop(payAmountCop)}`}
          </button>

          {wompiError && <p className="text-sm text-red-500 mt-2">{wompiError}</p>}

          {wompiLoading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="w-8 h-8 animate-spin text-[#1A1FE8]" />
            </div>
          ) : (
            wompiSession && <WompiWidgetCheckout session={wompiSession} />
          )}
        </section>
      )}

      {/* Sheet móvil + CTA fijo */}
      {!account.wompiEnabled && account.totalPendingCop > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900 text-sm">
          Paga por transferencia; Cartera registrará tu abono en el sistema.
        </div>
      )}

      {stickyPayVisible && (
        <div
          className="fixed bottom-0 inset-x-0 z-40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:hidden border-t backdrop-blur-md bg-white/90 dark:bg-[#06071A]/95"
          style={{ paddingLeft: 'max(1rem, env(safe-area-inset-left))', paddingRight: 'max(1rem, env(safe-area-inset-right))' }}
        >
          <button
            type="button"
            onClick={openPayFlow}
            className="w-full py-4 rounded-2xl bg-[#1A1FE8] text-white font-bold text-lg shadow-lg active:scale-[0.98]"
          >
            Pagar {formatCop(account.totalPendingCop)}
          </button>
        </div>
      )}

      {canPayWompi && showPaySheet && !wompiSession && (
        <div className="fixed inset-0 z-50 md:hidden">
          <button
            type="button"
            aria-label="Cerrar"
            className="absolute inset-0 bg-black/40"
            onClick={() => setShowPaySheet(false)}
          />
          <div
            className={`absolute bottom-0 left-0 right-0 max-h-[85vh] overflow-y-auto rounded-t-3xl border-t p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] ${
              theme === 'dark' ? 'bg-[#0D0F2E] border-blue-600/30' : 'bg-white border-gray-200'
            }`}
          >
            <div className="w-10 h-1 rounded-full bg-gray-300 mx-auto mb-4" />
            <h2 className="text-lg font-bold mb-1">¿Cuánto quieres pagar?</h2>
            <p className={`text-xs mb-4 ${muted}`}>Se aplica a las semanas más antiguas primero.</p>
            <div className="flex flex-wrap gap-2 mb-4">
              {quickAmounts.map((amount) => (
                <button
                  key={`sheet-${amount}`}
                  type="button"
                  disabled={wompiLoading}
                  onClick={() => payWithAmount(amount === account.totalPendingCop ? 'total' : amount)}
                  className="px-4 py-3 rounded-2xl text-sm font-semibold bg-gray-100 dark:bg-white/10 flex-1 min-w-[30%]"
                >
                  {amount === account.totalPendingCop ? 'Total' : formatCop(amount)}
                </button>
              ))}
            </div>
            <input
              type="text"
              inputMode="numeric"
              placeholder="Otro monto"
              value={partialCop}
              onChange={(e) => {
                setPartialCop(e.target.value);
                setWompiSession(null);
                setWompiError(null);
              }}
              className={`w-full px-4 py-3.5 rounded-2xl border text-base mb-4 ${
                theme === 'dark' ? 'bg-white/5 border-blue-600/30 text-white' : 'border-gray-200'
              }`}
            />
            <button
              type="button"
              disabled={wompiLoading}
              onClick={() => void startWompiCheckout(partialCop.trim() === '')}
              className="w-full py-4 rounded-2xl bg-[#1A1FE8] text-white font-bold disabled:opacity-60"
            >
              {wompiLoading ? 'Preparando…' : `Continuar · ${formatCop(payAmountCop)}`}
            </button>
            {wompiError && <p className="text-sm text-red-500 mt-3">{wompiError}</p>}
          </div>
        </div>
      )}

      {canPayWompi && showPaySheet && wompiSession && (
        <div className="fixed inset-0 z-50 md:hidden flex flex-col bg-white dark:bg-[#06071A]">
          <div className="shrink-0 flex items-center gap-2 p-4 border-b dark:border-white/10">
            <button type="button" className="text-sm font-medium text-[#1A1FE8]" onClick={() => setWompiSession(null)}>
              ← Monto
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            <WompiWidgetCheckout session={wompiSession} />
          </div>
        </div>
      )}
    </div>
  );
}