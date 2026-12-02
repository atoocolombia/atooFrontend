import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AlertCircle, Calendar, CheckCircle, Clock, Loader2, Wallet, XCircle } from 'lucide-react';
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

function RegisterStatusBadge({ kind }: { kind: RegisterRow['kind'] }) {
  if (kind === 'registered') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800">
        <CheckCircle className="w-3.5 h-3.5" />
        Registrado
      </span>
    );
  }
  if (kind === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-100 text-amber-900">
        <Clock className="w-3.5 h-3.5" />
        Pendiente
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-red-100 text-red-800">
      <XCircle className="w-3.5 h-3.5" />
      No aplicado
    </span>
  );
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
        setReconcileStatus(
          'El backend de pruebas no tiene WOMPI_TEST_PRIVATE_KEY. Pide un redeploy en Railway con esa variable.',
        );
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
  const registerRows = buildPaymentRegister(account);
  const pendingCount = registerRows.filter((r) => r.kind === 'pending').length;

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
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h3 className={`text-xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
            Registro de pagos
          </h3>
          {pendingCount > 0 && (
            <span className="text-sm font-medium text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1 rounded-full">
              {pendingCount} pendiente{pendingCount === 1 ? '' : 's'} de confirmación
            </span>
          )}
        </div>
        <p className={`text-sm mb-4 ${muted}`}>
          Aquí ves todos los abonos que ya aplicaron a tu saldo y los pagos con Wompi que aún esperan confirmación del
          servidor. El servidor revisa Wompi cada ~15 s mientras haya pendientes.
        </p>
        {pendingCount > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={reconcileBusy}
              onClick={() => void runManualReconcile()}
              className="px-4 py-2 rounded-xl bg-[#1A1FE8] text-white text-sm font-semibold disabled:opacity-60"
            >
              {reconcileBusy ? 'Consultando Wompi…' : 'Reintentar confirmación ahora'}
            </button>
            <span className={`text-xs ${muted}`}>
              Conciliación automática en servidor:{' '}
              {account.wompiReconcileAvailable ? (
                <span className="text-emerald-600 font-medium">activa</span>
              ) : (
                <span className="text-red-600 font-medium">inactiva (falta llave privada en Railway)</span>
              )}
            </span>
          </div>
        )}
        {reconcileStatus && (
          <p className="text-sm text-blue-800 bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 mb-4">
            {reconcileStatus}
          </p>
        )}
        {registerRows.length === 0 ? (
          <p className={`text-center py-8 ${muted}`}>Aún no hay pagos en tu historial.</p>
        ) : (
          <div className="space-y-3">
            {registerRows.map((row) => (
              <div
                key={row.key}
                className={`p-4 rounded-xl border ${
                  theme === 'dark'
                    ? row.kind === 'pending'
                      ? 'bg-amber-500/10 border-amber-500/30'
                      : 'bg-white/5 border-blue-600/20'
                    : row.kind === 'pending'
                      ? 'bg-amber-50/80 border-amber-200'
                      : 'bg-gray-50 border-gray-100'
                }`}
              >
                <div className="flex flex-wrap justify-between gap-2 items-start">
                  <div>
                    <p className={`font-semibold text-lg ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                      {formatCop(row.amountCop)}
                    </p>
                    <p className={`text-sm ${muted}`}>
                      {row.kind === 'registered' && (
                        <>
                          {formatPaymentDate(row.paidAt)}
                          {' · '}
                          {row.paymentMethod ?? row.source}
                        </>
                      )}
                      {row.kind === 'pending' && (
                        <>
                          Iniciado {formatPaymentDate(row.createdAt)}
                          {' · Wompi'}
                        </>
                      )}
                      {row.kind === 'failed' && (
                        <>
                          {formatPaymentDate(row.createdAt)}
                          {' · Wompi · '}
                          {row.status === 'DECLINED' ? 'rechazado' : 'error'}
                        </>
                      )}
                    </p>
                  </div>
                  <RegisterStatusBadge kind={row.kind} />
                </div>
                {row.kind === 'registered' && row.detail && (
                  <p className={`text-sm mt-2 ${muted}`}>{row.detail}</p>
                )}
                {row.kind === 'pending' && (
                  <p className="text-sm mt-2 text-amber-900/90">
                    {wompiPollActive ? (
                      <span className="inline-flex items-center gap-1">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Esperando confirmación de Wompi…
                      </span>
                    ) : (
                      'Si ya pagaste, el abono aparecerá como registrado en cuanto el servidor confirme.'
                    )}
                  </p>
                )}
              </div>
            ))}
          </div>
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
          {pendingCount > 0 && (
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mb-4">
              Tienes {pendingCount} pago(s) marcados como <strong>Pendiente</strong> en el registro de arriba. Si Wompi
              los aprobó, pasarán a <strong>Registrado</strong> en automático.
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