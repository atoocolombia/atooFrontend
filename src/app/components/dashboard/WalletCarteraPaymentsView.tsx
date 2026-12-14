import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  ArrowLeft,
  Calendar,
  CheckCircle,
  ChevronRight,
  Clock,
  Loader2,
  Pencil,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import {
  formatCop,
  formatPaymentDate,
  cancelWalletWompiIntent,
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
    if (i.status === 'DECLINED' || i.status === 'ERROR' || i.status === 'VOIDED') {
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
    const ageMs = Date.now() - new Date(i.createdAt).getTime();
    if (ageMs > 10 * 60 * 1000) {
      rows.push({
        key: `wompi-stale-${i.reference}`,
        sortAt: i.createdAt,
        kind: 'failed',
        amountCop: i.amountCop,
        createdAt: i.createdAt,
        status: 'VOIDED',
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

const MOVEMENTS_PAGE = 4;

function lineChargeTitle(kind: string, label: string): string {
  if (kind === 'WEEKLY_CANON') return 'Pago semanal';
  return label;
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
  const [payStep, setPayStep] = useState<'idle' | 'choose'>('idle');
  const [wompiLaunching, setWompiLaunching] = useState(false);
  const wompiLaunchReference = useRef<string | null>(null);
  const [payMode, setPayMode] = useState<'total' | 'other'>('total');
  const [showWeeks, setShowWeeks] = useState(false);
  const [showReconcileHelp, setShowReconcileHelp] = useState(false);
  const [showPaymentDetail, setShowPaymentDetail] = useState(false);
  const [movementsVisible, setMovementsVisible] = useState(MOVEMENTS_PAGE);

  const hasDebt = account.totalPendingCop > 0;
  const canPayWompi = account.wompiEnabled;

  const handledWompiReturn = useRef(false);
  const [wompiPollUntilMs, setWompiPollUntilMs] = useState(0);
  const pendingWompi = pendingWompiIntents(account);
  const wompiPollActive = wompiPollUntilMs > Date.now() || pendingWompi.length > 0;

  useEffect(() => {
    const open = searchParams.get('payOpen') === '1';
    const rawAmount = searchParams.get('payAmount');
    if (!open && !rawAmount) return;
    let amount: number | null = null;
    if (rawAmount) {
      const n = Number.parseInt(rawAmount, 10);
      if (Number.isFinite(n) && n > 0) {
        amount = hasDebt ? Math.min(n, account.totalPendingCop) : n;
      }
    }

    setPayStep('choose');
    setPayMode(amount != null ? 'other' : hasDebt ? 'total' : 'other');
    if (amount != null) {
      setPartialCop(String(amount));
    } else {
      setPartialCop('');
    }
    setWompiSession(null);
    setWompiError(null);

    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('payOpen');
        next.delete('payAmount');
        return next;
      },
      { replace: true },
    );
  }, [searchParams, setSearchParams, account.totalPendingCop, hasDebt]);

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
    if (!canPayWompi || (!hasDebt && useTotal)) return;
    setWompiLoading(true);
    setWompiError(null);
    setWompiSession(null);
    try {
      let amount: number | undefined;
      if (!useTotal) {
        const parsed = amountOverride ?? parsePartialAmount();
        if (parsed === null) {
          setWompiError(
            hasDebt ? 'Escribe un monto válido para el pago parcial (solo números).' : 'Escribe el monto del adelanto (solo números).',
          );
          return;
        }
        if (hasDebt && parsed > account.totalPendingCop) {
          setWompiError(`El monto no puede superar ${formatCop(account.totalPendingCop)}.`);
          return;
        }
        amount = parsed;
      }
      const session = await createWalletWompiSession(amount);
      wompiLaunchReference.current = session.reference;
      setWompiSession(session);
      setWompiLaunching(true);
      setPayStep('idle');
    } catch (err) {
      setWompiError(err instanceof Error ? err.message : 'No se pudo preparar Wompi');
      setWompiLaunching(false);
      setWompiSession(null);
      wompiLaunchReference.current = null;
      setPayStep('choose');
    } finally {
      setWompiLoading(false);
    }
  };

  const muted = theme === 'dark' ? 'text-gray-400' : 'text-gray-600';
  const card = theme === 'dark' ? 'bg-[#0D0F2E]/80 border-blue-600/20' : 'bg-white border-gray-100';
  const registerRows = buildPaymentRegister(account);
  const pendingCount = registerRows.filter((r) => r.kind === 'pending').length;

  const payAmountCop = useMemo(() => {
    if (payMode === 'total') return account.totalPendingCop;
    const parsed = parsePartialAmount();
    return parsed ?? 0;
  }, [partialCop, account.totalPendingCop, payMode]);

  const nextDueAt = account.invoices[0]?.paymentDueAt;
  const nextDueLabel = nextDueAt
    ? new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }).format(
        new Date(nextDueAt),
      )
    : null;

  const openPayFlow = () => {
    setPayStep('choose');
    setPayMode(hasDebt ? 'total' : 'other');
    setPartialCop('');
    setWompiSession(null);
    setWompiError(null);
  };

  const voidWompiLaunch = async (reference: string | null) => {
    if (!reference) return;
    try {
      await cancelWalletWompiIntent(reference);
    } catch {
      /* no bloquear cierre de UI */
    }
    await onReload({ silent: true });
  };

  const closePayFlow = () => {
    void voidWompiLaunch(wompiSession?.reference ?? wompiLaunchReference.current);
    setPayStep('idle');
    setWompiLaunching(false);
    wompiLaunchReference.current = null;
    setWompiSession(null);
    setWompiError(null);
  };

  const wompiSessionRef = useRef<WompiWidgetSession | null>(null);
  wompiSessionRef.current = wompiSession;

  const onWompiLaunchOpened = useCallback(() => {
    setWompiLaunching(false);
    wompiLaunchReference.current = null;
    setWompiSession(null);
  }, []);

  const onWompiLaunchFailed = useCallback(() => {
    setWompiError('No se pudo abrir Wompi. Intenta de nuevo.');
    setWompiLaunching(false);
    setPayStep('choose');
    const ref = wompiSessionRef.current?.reference ?? wompiLaunchReference.current;
    if (ref) void voidWompiLaunch(ref);
    setWompiSession(null);
    wompiLaunchReference.current = null;
  }, []);

  const continueToWompi = () => {
    if (payMode === 'total') {
      void startWompiCheckout(true);
      return;
    }
    const parsed = parsePartialAmount();
    if (parsed === null) {
      setWompiError(hasDebt ? 'Escribe el monto del pago parcial (solo números).' : 'Escribe el monto del adelanto (solo números).');
      return;
    }
    void startWompiCheckout(false, parsed);
  };

  const partialParsed = parsePartialAmount();
  const canContinue =
    payMode === 'total'
      ? hasDebt && account.totalPendingCop > 0
      : partialParsed != null && (partialParsed > 0) && (!hasDebt || partialParsed <= account.totalPendingCop);

  const payPrimaryLabel = hasDebt ? 'Pagar' : 'Adelantar pago';
  const otherPayLabel = hasDebt ? 'Pago parcial' : 'Adelanto';
  const otherPaySummaryLabel = hasDebt ? 'Pago parcial' : 'Adelanto';

  const visibleMovements = registerRows.slice(0, movementsVisible);
  const hasMoreMovements = registerRows.length > movementsVisible;
  const oldestHidden = hasMoreMovements ? registerRows[movementsVisible]?.sortAt : null;

  const outlinePayTile =
    theme === 'dark'
      ? 'rounded-2xl border-2 border-white/15 bg-white/5 p-4 w-full text-left'
      : 'rounded-2xl border-2 border-gray-200 bg-white p-4 w-full text-left';

  const wompiPayTile =
    'rounded-2xl w-full p-5 text-left text-white bg-[#1A1FE8] shadow-lg active:scale-[0.99] transition-transform disabled:opacity-60';

  const renderChoosePayment = (fullScreen: boolean) => (
    <div
      className={
        fullScreen
          ? 'flex flex-col h-full max-h-[96dvh] min-h-0 bg-gray-50 dark:bg-[#06071A]'
          : `rounded-2xl border p-4 sm:p-6 ${card}`
      }
    >
      {fullScreen && (
        <div
          className="shrink-0 flex items-center gap-2 px-4 py-3 border-b border-gray-200 dark:border-white/10 bg-white dark:bg-[#0D0F2E]"
          style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}
        >
          <button
            type="button"
            onClick={closePayFlow}
            className="flex items-center gap-1 p-2 -ml-2 rounded-full text-[#1A1FE8] font-semibold text-sm"
          >
            <ArrowLeft className="w-5 h-5 shrink-0" />
            Volver a Pagos
          </button>
          <h2 className="text-lg font-bold flex-1 text-center pr-16">Elige tu pago</h2>
        </div>
      )}

      {!fullScreen && (
        <div className="flex items-center justify-between gap-2 mb-2">
          <h2 className={`text-base font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>Elige tu pago</h2>
          <button type="button" className="text-sm font-medium text-[#1A1FE8]" onClick={closePayFlow}>
            Volver
          </button>
        </div>
      )}

      <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${fullScreen ? 'px-4 py-5' : ''}`}>
        <p className={`text-sm mb-4 ${muted}`}>
          {account.overdueInvoicesCount > 0
            ? 'Tienes pagos vencidos. Regulariza hoy para evitar más atrasos.'
            : hasDebt
              ? 'Puedes pagar la deuda total o un abono parcial; se aplica a las semanas más antiguas primero.'
              : 'No tienes deuda pendiente. Puedes adelantar un monto para cuando se genere la próxima obligación.'}
        </p>

        <div className={`rounded-2xl px-4 py-3 mb-5 text-sm flex gap-2 ${theme === 'dark' ? 'bg-white/5' : 'bg-gray-100'}`}>
          <Calendar className="w-5 h-5 shrink-0 text-[#1A1FE8]" />
          <p className={muted}>
            {account.totalPendingCop <= 0
              ? 'Estás al día. Igual puedes adelantar cuando tengas nueva obligación.'
              : account.overdueInvoicesCount > 0
                ? `Hay ${account.overdueInvoicesCount} semana(s) vencida(s).`
                : nextDueLabel
                  ? `Próximo vencimiento: ${nextDueLabel}`
                  : 'Saldo pendiente en tu cartera semanal.'}
          </p>
        </div>

        <div className="space-y-3 mb-4">
          {hasDebt && (
            <button
              type="button"
              disabled={wompiLoading}
              className={wompiPayTile}
              onClick={() => {
                setPayMode('total');
                setPartialCop('');
                setWompiError(null);
                void startWompiCheckout(true);
              }}
            >
              <p className="text-sm font-medium text-white/85">Deuda total</p>
              <p className="text-2xl font-bold mt-1 tabular-nums">{formatCop(account.totalPendingCop)}</p>
              <p className="text-sm font-semibold mt-2 flex items-center gap-2">
                {wompiLoading && payMode === 'total' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : null}
                Pagar con Wompi
              </p>
            </button>
          )}

          {hasDebt && payMode !== 'other' ? (
            <button
              type="button"
              className={outlinePayTile}
              onClick={() => {
                setPayMode('other');
                setWompiError(null);
              }}
            >
              <p className={`text-sm font-medium flex items-center gap-1 ${muted}`}>
                {otherPayLabel} <Pencil className="w-3.5 h-3.5" />
              </p>
              <p className={`text-base font-semibold mt-1 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                Elige otro monto y paga con Wompi
              </p>
            </button>
          ) : null}

          {payMode === 'other' && (
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-200' : 'text-gray-700'}`}>
                {hasDebt ? 'Monto del pago parcial' : 'Monto del adelanto'}
              </label>
              <input
                type="text"
                inputMode="numeric"
                autoFocus={fullScreen}
                placeholder={hasDebt ? `Máximo ${formatCop(account.totalPendingCop)}` : 'Ej. 50.000'}
                value={partialCop}
                onChange={(e) => {
                  setPartialCop(e.target.value);
                  setWompiSession(null);
                  setWompiError(null);
                }}
                className={`w-full px-4 py-3.5 rounded-2xl border text-base ${
                  theme === 'dark' ? 'bg-white/5 border-blue-600/30 text-white' : 'border-gray-200 bg-white'
                }`}
              />
              {partialCop.trim() && !canContinue && (
                <p className="text-xs text-red-500 mt-2">
                  {hasDebt ? 'Revisa el monto (máximo tu deuda pendiente).' : 'Ingresa un monto mayor que cero.'}
                </p>
              )}
            </div>
          )}

          {payMode === 'other' && canContinue ? (
            <button
              type="button"
              disabled={wompiLoading}
              className={wompiPayTile}
              onClick={() => continueToWompi()}
            >
              <p className="text-sm font-medium text-white/85">{otherPaySummaryLabel}</p>
              <p className="text-2xl font-bold mt-1 tabular-nums">{formatCop(partialParsed!)}</p>
              <p className="text-sm font-semibold mt-2 flex items-center gap-2">
                {wompiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {hasDebt ? 'Pagar con Wompi' : 'Adelantar con Wompi'}
              </p>
            </button>
          ) : null}
        </div>

        {hasDebt && (
          <div className={`rounded-2xl border p-4 text-xs leading-relaxed mb-2 ${card}`}>
            <p className={muted}>
              Un <strong>pago parcial</strong> reduce tu saldo aunque no cubras todo. No incluye transacciones que Wompi
              aún esté procesando.
            </p>
          </div>
        )}

        {wompiError && <p className="text-sm text-red-500 mt-2">{wompiError}</p>}
      </div>

      {fullScreen && (
        <div className="shrink-0 h-[max(0.5rem,env(safe-area-inset-bottom))] bg-gray-50 dark:bg-[#06071A]" />
      )}
    </div>
  );

  return (
    <div className={`max-w-lg mx-auto space-y-4 pb-8 md:pb-8 lg:max-w-none lg:space-y-6`}>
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
      </section>

      {/* Tarjeta resumen — estilo Rappi (acciones bajo el monto) */}
      {(canPayWompi || account.invoices.length > 0) && (
        <section className={`rounded-2xl border shadow-sm p-5 ${card}`}>
          <div className="flex items-center justify-between gap-2 mb-4">
            <p className={`text-sm font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              {account.overdueInvoicesCount > 0
                ? 'Regulariza tu pago'
                : account.totalPendingCop > 0
                  ? 'Pendiente por pagar'
                  : 'Estás al día'}
            </p>
            {nextDueLabel && (
              <p className={`text-sm font-bold tabular-nums ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                {nextDueLabel}
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowPaymentDetail(true)}
              className={`${canPayWompi ? 'flex-1' : 'w-full'} py-3 rounded-full border text-sm font-semibold ${
                theme === 'dark' ? 'border-white/20 text-white' : 'border-gray-200 text-gray-800 bg-white'
              }`}
            >
              Detalle de pago
            </button>
            {canPayWompi && (
              <button
                type="button"
                onClick={openPayFlow}
                className="flex-1 py-3 rounded-full bg-[#1A1FE8] text-white text-sm font-semibold shadow-md active:scale-[0.98]"
              >
                {payPrimaryLabel}
              </button>
            )}
          </div>
        </section>
      )}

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
            {visibleMovements.map((row) => (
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
                    {row.kind === 'failed' &&
                      `${row.status === 'VOIDED' ? 'No completado' : 'Rechazado'} · ${formatPaymentDate(row.createdAt)}`}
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

        {hasMoreMovements && (
          <button
            type="button"
            className="mt-3 w-full py-2.5 text-sm font-semibold text-[#1A1FE8]"
            onClick={() => setMovementsVisible((n) => n + MOVEMENTS_PAGE)}
          >
            Ver más
            {oldestHidden ? ` · desde ${formatPaymentDate(oldestHidden)}` : ''}
          </button>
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
      <section id="detalle-semanas" className={`rounded-2xl border overflow-hidden ${card}`}>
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

      {!account.wompiEnabled && account.totalPendingCop > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900 text-sm">
          Paga por transferencia; Cartera registrará tu abono en el sistema.
        </div>
      )}

      {showPaymentDetail && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
          <button
            type="button"
            aria-label="Cerrar"
            className="absolute inset-0 bg-black/45"
            onClick={() => setShowPaymentDetail(false)}
          />
          <div
            className={`relative w-full max-h-[88dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl sm:max-w-lg border p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] ${card}`}
          >
            <div className="flex items-center justify-between gap-2 mb-4">
              <h3 className={`text-lg font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                Detalle de pago
              </h3>
              <button type="button" className="text-sm font-medium text-[#1A1FE8]" onClick={() => setShowPaymentDetail(false)}>
                Cerrar
              </button>
            </div>
            {account.invoices.length === 0 ? (
              <p className={`text-sm ${muted}`}>No hay obligaciones abiertas en este momento.</p>
            ) : (
              <div className="space-y-5">
                {account.invoices.map((inv) => (
                  <div key={inv.id}>
                    <p className={`text-xs font-semibold uppercase tracking-wide mb-2 ${muted}`}>
                      {inv.servicePeriodLabel}
                    </p>
                    <ul className="space-y-2">
                      {inv.lines.map((line) => (
                        <li
                          key={`${inv.id}-${line.kind}-${line.label}-${line.amountCop}`}
                          className={`flex items-start justify-between gap-3 p-3 rounded-xl ${
                            theme === 'dark' ? 'bg-white/5' : 'bg-gray-50'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className={`text-sm font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                              {lineChargeTitle(line.kind, line.label)}
                            </p>
                            {line.installmentCurrent != null && line.installmentTotal != null && (
                              <span className="inline-block mt-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-violet-100 text-violet-900">
                                {line.installmentCurrent}/{line.installmentTotal}
                              </span>
                            )}
                          </div>
                          <p className="font-bold text-sm tabular-nums shrink-0">{formatCop(line.amountCop)}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
            <p className={`mt-4 text-xs ${muted}`}>
              El pago semanal siempre aparece. Otros cargos (repuestos, taller, etc.) muestran su cuota cuando están
              diferidos.
            </p>
          </div>
        </div>
      )}

      {canPayWompi && payStep === 'choose' && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end md:justify-center md:items-center md:p-4">
          <button type="button" aria-label="Volver a Pagos" className="absolute inset-0 bg-black/45" onClick={closePayFlow} />
          <div className="relative pointer-events-auto w-full md:max-w-lg md:max-h-[min(92dvh,700px)] h-[min(96dvh,100%)] md:h-auto flex flex-col rounded-t-3xl md:rounded-2xl overflow-hidden shadow-2xl bg-white dark:bg-[#06071A]">
            {renderChoosePayment(true)}
          </div>
        </div>
      )}

      {wompiLaunching && wompiSession && (
        <WompiWidgetCheckout
          session={wompiSession}
          autoOpen
          onAutoOpen={onWompiLaunchOpened}
          onAutoOpenFailed={onWompiLaunchFailed}
        />
      )}

      {wompiLaunching && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center px-6 bg-black/50">
          <div className={`rounded-2xl border p-6 max-w-sm w-full text-center shadow-xl ${card}`}>
            <Loader2 className="w-8 h-8 animate-spin text-[#1A1FE8] mx-auto mb-3" />
            <p className={`font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>Abriendo Wompi…</p>
            <p className={`text-sm mt-1 ${muted}`}>Completa el pago en la ventana de Wompi.</p>
            <button type="button" className="mt-4 text-sm font-medium text-[#1A1FE8]" onClick={() => closePayFlow()}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}