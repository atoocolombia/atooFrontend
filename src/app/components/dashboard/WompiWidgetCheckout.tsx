import { useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import type { WompiWidgetSession } from '../../../lib/wompiApi';

type Props = {
  session: WompiWidgetSession | null;
  /** Abre el checkout de Wompi en cuanto carga el widget (sin segundo clic). Solo una vez por referencia. */
  autoOpen?: boolean;
  onAutoOpen?: () => void;
  onAutoOpenFailed?: () => void;
};

function tryClickWompiButton(host: HTMLElement): boolean {
  const selectors = ['button', 'a[href]', '[role="button"]', 'input[type="button"]', 'input[type="submit"]'];
  for (const sel of selectors) {
    const el = host.querySelector(sel) as HTMLElement | null;
    if (el) {
      el.click();
      return true;
    }
  }
  return false;
}

/** Botón oficial Wompi según https://docs.wompi.co/docs/colombia/widget-checkout-web/ */
export function WompiWidgetCheckout({ session, autoOpen, onAutoOpen, onAutoOpenFailed }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onAutoOpenRef = useRef(onAutoOpen);
  const onAutoOpenFailedRef = useRef(onAutoOpenFailed);
  /** Evita reinyectar script / reabrir popup si el padre re-renderiza (p. ej. polling). */
  const bootstrappedRef = useRef<string | null>(null);
  const autoOpenedRef = useRef<string | null>(null);

  onAutoOpenRef.current = onAutoOpen;
  onAutoOpenFailedRef.current = onAutoOpenFailed;

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !session) return;

    if (bootstrappedRef.current === session.reference) {
      return;
    }
    bootstrappedRef.current = session.reference;
    autoOpenedRef.current = null;

    let cancelled = false;
    const timeouts: number[] = [];

    host.innerHTML = '';
    const form = document.createElement('form');
    const script = document.createElement('script');
    script.src = 'https://checkout.wompi.co/widget.js';
    script.setAttribute('data-render', 'button');
    script.setAttribute('data-public-key', session.publicKey);
    script.setAttribute('data-currency', session.currency);
    script.setAttribute('data-amount-in-cents', String(session.amountInCents));
    script.setAttribute('data-reference', session.reference);
    script.setAttribute('data-signature:integrity', session.integritySignature);
    script.setAttribute('data-redirect-url', session.redirectUrl);
    if (session.customerEmail) {
      script.setAttribute('data-customer-data:email', session.customerEmail);
    }
    if (session.customerFullName) {
      script.setAttribute('data-customer-data:full-name', session.customerFullName);
    }
    form.appendChild(script);
    host.appendChild(form);

    const scheduleAutoOpen = () => {
      if (!autoOpen || cancelled) return;
      if (autoOpenedRef.current === session.reference) return;

      let tries = 0;
      const tick = () => {
        if (cancelled) return;
        if (autoOpenedRef.current === session.reference) return;
        if (tryClickWompiButton(host)) {
          autoOpenedRef.current = session.reference;
          onAutoOpenRef.current?.();
          return;
        }
        tries += 1;
        if (tries >= 40) {
          onAutoOpenFailedRef.current?.();
          return;
        }
        timeouts.push(window.setTimeout(tick, 125));
      };
      timeouts.push(window.setTimeout(tick, 80));
    };

    script.onload = scheduleAutoOpen;
    script.onerror = () => {
      if (!cancelled) onAutoOpenFailedRef.current?.();
    };

    return () => {
      cancelled = true;
      for (const id of timeouts) window.clearTimeout(id);
    };
  }, [session, autoOpen]);

  if (!session) {
    return (
      <div className="flex items-center gap-2 text-gray-500 py-6 justify-center">
        <Loader2 className="w-5 h-5 animate-spin" />
        Preparando pago seguro…
      </div>
    );
  }

  if (autoOpen) {
    return (
      <div ref={hostRef} className="sr-only" aria-hidden="true">
        <span>Wompi</span>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-500 text-center">
        Monto a pagar: <strong>{session.amountCop.toLocaleString('es-CO')} COP</strong> (una sola cuota; el
        monto no se puede cambiar en pantalla).
      </p>
      <div ref={hostRef} className="flex justify-center min-h-[52px]" />
    </div>
  );
}