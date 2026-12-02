import { useCallback, useEffect, useState } from 'react';
import { apiFetch, parseErrorResponse } from './http';
import { formatCop, formatPaymentDate } from './paymentsApi';

export type WalletAccountInvoice = {
  id: string;
  status: string;
  totalDueCop: number;
  totalAllocatedCop: number;
  pendingCop: number;
  paymentDueAt: string;
  servicePeriodLabel: string;
  lines: {
    kind: string;
    label: string;
    amountCop: number;
    installmentCurrent?: number;
    installmentTotal?: number;
  }[];
};

export type WalletAccountPayment = {
  id: string;
  amountCop: number;
  paidAt: string;
  source: string;
  paymentMethod: string | null;
  allocations: { invoiceId: string; amountCop: number; servicePeriodLabel: string }[];
};

export type WalletWompiIntent = {
  reference: string;
  amountCop: number;
  status: string;
  createdAt: string;
  walletApplied: boolean;
};

export type WalletAccount = {
  engineVersion: number;
  wompiEnabled: boolean;
  wompiSandbox: boolean;
  wompiReconcileAvailable: boolean;
  contract: {
    id: string;
    vehiclePlate: string;
    vehicleCategory: string;
    weeklyCanonCop: number;
    exemptWeeksTotal: number;
    exemptWeeksUsed: number;
    status: string;
  };
  totalPendingCop: number;
  overdueInvoicesCount: number;
  invoices: WalletAccountInvoice[];
  recentPayments: WalletAccountPayment[];
  recentWompiIntents: WalletWompiIntent[];
};

export async function cancelWalletWompiIntent(reference: string): Promise<{ cancelled: boolean }> {
  const res = await apiFetch('/api/v1/wallet/wompi/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reference }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }
  return res.json() as Promise<{ cancelled: boolean }>;
}

export async function reconcileWalletWompiPayments(): Promise<{
  reconcile: {
    scanned: number;
    fulfilled: number;
    pendingExternal: number;
    privateApiConfigured: boolean;
    errors: string[];
  };
  account: WalletAccount | null;
}> {
  const res = await apiFetch('/api/v1/wallet/wompi/reconcile', { method: 'POST' });
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }
  const body = (await res.json()) as {
    reconcile: {
      scanned: number;
      fulfilled: number;
      pendingExternal: number;
      privateApiConfigured: boolean;
      errors: string[];
    };
    account?: WalletAccount | null;
  };
  return { reconcile: body.reconcile, account: body.account ?? null };
}

export async function fetchWalletAccount(): Promise<WalletAccount | null> {
  const res = await apiFetch('/api/v1/wallet/account');
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }
  const body = (await res.json()) as { account?: WalletAccount };
  return body.account ?? null;
}

export type RegisterWalletPaymentInput = {
  userId: string;
  amountCop: number;
  paymentMethod: string;
  paymentReference?: string;
  paidAt?: string;
  notes?: string;
  payerName?: string;
};

export async function registerWalletPaymentAdmin(input: RegisterWalletPaymentInput): Promise<{
  paymentId: string;
  appliedCop: number;
  allocationCount: number;
}> {
  const res = await apiFetch('/api/v1/admin/wallet/payments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }
  return res.json() as Promise<{
    paymentId: string;
    appliedCop: number;
    allocationCount: number;
  }>;
}

export async function generateWalletInvoicesAdmin(referenceDate?: string): Promise<unknown> {
  const res = await apiFetch('/api/v1/admin/wallet/generate-invoices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(referenceDate ? { referenceDate } : {}),
  });
  if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }
  return res.json();
}

export function useWalletAccount() {
  const [account, setAccount] = useState<WalletAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setError(null);
    try {
      const data = await fetchWalletAccount();
      setAccount(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar cartera');
      if (!opts?.silent) setAccount(null);
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { account, loading, error, reload };
}

export { formatCop, formatPaymentDate };