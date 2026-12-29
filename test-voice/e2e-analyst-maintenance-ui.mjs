#!/usr/bin/env node
/**
 * Recorrido analista en navegador (Playwright): batch con rechazo, corrección, mantenimiento hecho.
 */
import { chromium } from 'playwright';

const BASE = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4173';
const API_BASE = process.env.E2E_API_BASE ?? 'http://127.0.0.1:4010';
const PASS = process.env.E2E_MAINT_PASSWORD ?? 'E2eTestPass1!';

async function apiLogin(email) {
  const res = await fetch(`${API_BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASS }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `login ${email}`);
  return data;
}

async function injectSession(page, data) {
  await page.addInitScript(
    ({ sess, tok }) => {
      const raw = JSON.stringify(sess);
      localStorage.setItem('atooUserSession', raw);
      sessionStorage.setItem('atooUserSession', raw);
      localStorage.setItem('atoo_access_token', tok);
      sessionStorage.setItem('atoo_access_token', tok);
    },
    {
      sess: {
        user: {
          id: data.id,
          email: data.email,
          userType: data.userType,
          phone: data.phone ?? null,
          createdAt: data.createdAt,
        },
        expiresAt: Date.now() + 86400000,
      },
      tok: data.token,
    },
  );
}

export async function runAnalystMaintenanceUiE2e() {
  const results = [];
  const record = (name, ok, detail = '') => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} [UI] ${name}${detail ? ` — ${detail}` : ''}`);
  };

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();

  const analyst = await apiLogin('analyst-e2e@example.test');
  await injectSession(page, analyst);
  await page.goto(`${BASE}/analista?view=weekly-odometer`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: /Kilometraje semanal/i }).waitFor({ timeout: 45_000 });

  const nammiRow = page.locator('tr', { hasText: 'nammi-e2e@example.test' }).first();
  const skyRow = page.locator('tr', { hasText: 'sky-e2e@example.test' }).first();

  await nammiRow.locator('input[inputmode="numeric"]').fill('8600');
  await skyRow.locator('input[inputmode="numeric"]').fill('14000');
  await page.getByRole('button', { name: /Guardar.*kilometraje/i }).click();
  await skyRow.getByText(/no puede ser menor/i).waitFor({ timeout: 20_000 });
  record('Fila rechazada muestra error de km menor', true);

  const fleet1 = await (
    await fetch(`${API_BASE}/api/v1/analyst/maintenance/fleet-odometer`, {
      headers: { Authorization: `Bearer ${analyst.token}` },
    })
  ).json();
  const nammiFleet = fleet1.rows?.find((r) => r.userId === 'USR-E2E-NAMMI');
  record(
    'Nammi guardado aunque Sky falle',
    nammiFleet?.latestOdometerKm === 8600,
    `latest=${nammiFleet?.latestOdometerKm}`,
  );

  await skyRow.locator('input[inputmode="numeric"]').fill('');
  await page
    .locator('tr', { hasText: 'nammi-e2e@example.test' })
    .first()
    .getByRole('button', { name: /Historial/i })
    .click();
  await page.getByText('Historial de lecturas').waitFor({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Corregir' }).first().click();
  await nammiRow.locator('input[inputmode="numeric"]').fill('8650');
  await page.getByRole('button', { name: /Guardar.*kilometraje/i }).click();
  await page.waitForTimeout(1200);

  const fleet2 = await (
    await fetch(`${API_BASE}/api/v1/analyst/maintenance/fleet-odometer`, {
      headers: { Authorization: `Bearer ${analyst.token}` },
    })
  ).json();
  const nammi2 = fleet2.rows?.find((r) => r.userId === 'USR-E2E-NAMMI');
  record(
    'Corrección desde historial actualiza km',
    nammi2?.latestOdometerKm === 8650,
    `latest=${nammi2?.latestOdometerKm}`,
  );

  await page.locator('select').first().selectOption({ index: 0 });
  await page.getByRole('button', { name: 'Registrar' }).click();
  await page.waitForTimeout(1200);

  const client = await apiLogin('nammi-e2e@example.test');
  const dash = await (
    await fetch(`${API_BASE}/api/v1/client/maintenance`, {
      headers: { Authorization: `Bearer ${client.token}` },
    })
  ).json();
  record(
    'Mantenimiento marcado hecho en portal cliente',
    (dash.maintenance?.completedVisits?.length ?? 0) > 0,
  );

  await browser.close();
  return results;
}