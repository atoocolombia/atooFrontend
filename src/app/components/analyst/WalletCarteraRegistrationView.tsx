import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, Wallet } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import {
  formatCop,
  generateWalletInvoicesAdmin,
  registerWalletPaymentAdmin,
} from '../../../lib/walletApi';
import {
  PAYMENT_METHOD_OPTIONS,
  searchPaymentClients,
  toDateTimeLocalValue,
  type ClientPaymentLookup,
} from '../../../lib/paymentsApi';

export function WalletCarteraRegistrationView() {
  const { theme } = useTheme();
  const [clientSearch, setClientSearch] = useState('');
  const [searchResults, setSearchResults] = useState<ClientPaymentLookup[]>([]);
  const [userId, setUserId] = useState('');
  const [clientLabel, setClientLabel] = useState('');
  const [amountCop, setAmountCop] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('transferencia');
  const [paymentReference, setPaymentReference] = useState('');
  const [paidAt, setPaidAt] = useState(() => toDateTimeLocalValue());
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [invoicing, setInvoicing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [invoiceResult, setInvoiceResult] = useState<string | null>(null);

  const inputClass =
    theme === 'dark' ? 'bg-white/5 border-blue-600/30 text-white' : 'bg-white border-gray-200 text-gray-900';
  const cardClass =
    theme === 'dark' ? 'bg-white/5 border-blue-600/20 text-white' : 'bg-white border-gray-200 text-gray-900';

  const searchClients = useCallback(async (q: string) => {
    if (q.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    try {
      setSearchResults(await searchPaymentClients(q));
    } catch {
      setSearchResults([]);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void searchClients(clientSearch), 300);
    return () => window.clearTimeout(t);
  }, [clientSearch, searchClients]);

  const pickClient = (row: ClientPaymentLookup) => {
    if (!row.userId) {
      setError('Este cliente no tiene usuario en el portal; no se puede usar cartera.');
      return;
    }
    setUserId(row.userId);
    const label = `${row.clientName} · ${row.idDocumentNumber}`;
    setClientLabel(label);
    setClientSearch(label);
    setSearchResults([]);
    setError(null);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const amount = Number(amountCop.replace(/\D/g, '') || amountCop);
    if (!userId.trim()) {
      setError('Selecciona un conductor con cuenta en el portal.');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Monto inválido');
      return;
    }
    setSaving(true);
    try {
      const result = await registerWalletPaymentAdmin({
        userId: userId.trim(),
        amountCop: amount,
        paymentMethod,
        paymentReference: paymentReference.trim() || undefined,
        paidAt: paidAt ? new Date(paidAt).toISOString() : undefined,
        notes: notes.trim() || undefined,
      });
      setSuccess(
        `Pago registrado (${formatCop(result.appliedCop)}) · ${result.allocationCount} obligación(es) actualizada(s).`,
      );
      setAmountCop('');
      setPaymentReference('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar');
    } finally {
      setSaving(false);
    }
  };

  const runGenerateInvoices = async () => {
    setInvoicing(true);
    setInvoiceResult(null);
    setError(null);
    try {
      const body = (await generateWalletInvoicesAdmin()) as {
        created?: number;
        skipped?: number;
      };
      setInvoiceResult(`Facturación: ${body.created ?? 0} creadas, ${body.skipped ?? 0} omitidas.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al facturar');
    } finally {
      setInvoicing(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1
          className={`text-2xl font-bold flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}
        >
          <Wallet className="w-7 h-7 text-[#1A1FE8]" />
          Cartera semanal (FIFO)
        </h1>
        <p className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>
          Registra abonos contra obligaciones semanales. Requiere motor de cartera activo en el servidor.
        </p>
      </div>

      <div className={`rounded-2xl border p-4 flex flex-wrap gap-3 items-center ${cardClass}`}>
        <button
          type="button"
          onClick={() => void runGenerateInvoices()}
          disabled={invoicing}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1A1FE8] text-white font-medium disabled:opacity-60"
        >
          {invoicing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          Generar obligaciones de la semana
        </button>
        {invoiceResult && <p className="text-sm text-emerald-600">{invoiceResult}</p>}
      </div>

      {error && (
        <p className="text-sm text-red-500 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3">{error}</p>
      )}
      {success && (
        <p className="text-sm text-emerald-700 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-4 py-3">
          {success}
        </p>
      )}

      <form onSubmit={(e) => void handleRegister(e)} className={`rounded-2xl border p-6 space-y-4 ${cardClass}`}>
        <div>
          <label className="block text-sm font-medium mb-1">Buscar conductor</label>
          <input
            className={`w-full rounded-xl border px-4 py-3 ${inputClass}`}
            value={clientSearch}
            onChange={(e) => setClientSearch(e.target.value)}
            placeholder="Nombre o cédula"
          />
          {searchResults.length > 0 && (
            <ul
              className={`mt-1 max-h-48 overflow-y-auto rounded-xl border ${theme === 'dark' ? 'border-blue-600/30' : 'border-gray-200'}`}
            >
              {searchResults.map((row) => (
                <li key={`${row.idDocumentNumber}-${row.source}`}>
                  <button
                    type="button"
                    className="w-full text-left px-4 py-2 hover:bg-[#1A1FE8]/10 text-sm"
                    onClick={() => pickClient(row)}
                  >
                    {row.clientName} · {row.idDocumentNumber}
                    {row.userId ? '' : ' (sin portal)'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {userId && (
            <p className="text-xs mt-2 opacity-70">
              userId: {userId}
              {clientLabel ? ` — ${clientLabel}` : ''}
            </p>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Monto (COP)</label>
            <input
              required
              className={`w-full rounded-xl border px-4 py-3 ${inputClass}`}
              value={amountCop}
              onChange={(e) => setAmountCop(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Medio de pago</label>
            <select
              className={`w-full rounded-xl border px-4 py-3 ${inputClass}`}
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
            >
              {PAYMENT_METHOD_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Referencia</label>
            <input
              className={`w-full rounded-xl border px-4 py-3 ${inputClass}`}
              value={paymentReference}
              onChange={(e) => setPaymentReference(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Fecha del pago</label>
            <input
              type="datetime-local"
              className={`w-full rounded-xl border px-4 py-3 ${inputClass}`}
              value={paidAt}
              onChange={(e) => setPaidAt(e.target.value)}
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Notas</label>
          <textarea
            rows={2}
            className={`w-full rounded-xl border px-4 py-3 ${inputClass}`}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full sm:w-auto px-6 py-3 rounded-xl bg-[#1A1FE8] text-white font-semibold disabled:opacity-60 flex items-center justify-center gap-2"
        >
          {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : null}
          Registrar abono (FIFO)
        </button>
      </form>
    </div>
  );
}