#!/usr/bin/env node
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = process.env.E2E_API_BASE ?? 'http://127.0.0.1:4010';
const BASE = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4173';
const PASS = process.env.E2E_MAINT_PASSWORD ?? 'E2eTestPass1!';
const MAX_H = 2500;
const OUT =
  process.env.MAINTENANCE_SCREEN_DIR ??
  path.resolve(
    __dirname,
    '../../../../Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-964fd83a-7828-41af-a3ba-7114e378df06/files/media/mantenimientos',
  );

async function apiLogin(email) {
  const res = await fetch(`${API_BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASS }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? email);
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
      localStorage.setItem('atooPushActivated', '1');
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

async function clipShot(page, filePath, width) {
  const height = Math.min(
    MAX_H,
    await page.evaluate(() => document.documentElement.scrollHeight),
  );
  await page.screenshot({
    path: filePath,
    clip: { x: 0, y: 0, width, height },
  });
  console.log('wrote', filePath, `${width}x${height}`);
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const analyst = await apiLogin('analyst-e2e@example.test');

  await fetch(`${API_BASE}/api/v1/analyst/maintenance/odometer/batch`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${analyst.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      readings: [
        { userId: 'USR-E2E-NAMMI', odometerKm: 6500 },
        { userId: 'USR-E2E-SKY', odometerKm: 18500 },
      ],
    }),
  });
  await fetch(`${API_BASE}/api/v1/analyst/maintenance/record`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${analyst.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      userId: 'USR-E2E-NAMMI',
      planItemKey: 'nammi-v-5000',
      performedAt: '2025-10-01T12:00:00.000Z',
      odometerKm: 5100,
      notes: 'Primera revisión confirmada en taller',
    }),
  });

  const browser = await chromium.launch();
  const mobileContext = await browser.newContext({ ...devices['iPhone 13'] });
  const mPage = await mobileContext.newPage();
  const nammiClient = await apiLogin('nammi-e2e@example.test');
  await injectSession(mPage, nammiClient);
  await mPage.goto(`${BASE}/dashboard?view=maintenance`, { waitUntil: 'domcontentloaded' });
  await mPage.getByRole('heading', { name: 'Mantenimientos' }).waitFor({ timeout: 45_000 });
  await mPage.getByText('Ya hechos').waitFor();
  await clipShot(
    mPage,
    path.join(OUT, 'v3-cliente-proximo-y-hechos.png'),
    devices['iPhone 13'].viewport.width,
  );

  await injectSession(mPage, await apiLogin('sky-e2e@example.test'));
  await mPage.goto(`${BASE}/dashboard?view=maintenance`, { waitUntil: 'domcontentloaded' });
  await mPage.getByText('Se acerca').waitFor({ timeout: 45_000 });
  await clipShot(
    mPage,
    path.join(OUT, 'v3-cliente-vencido.png'),
    devices['iPhone 13'].viewport.width,
  );
  await mobileContext.close();

  const desktop = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const dPage = await desktop.newPage();
  await injectSession(dPage, analyst);
  await dPage.goto(`${BASE}/analista?view=weekly-odometer`, { waitUntil: 'domcontentloaded' });
  await dPage.getByRole('heading', { name: /Kilometraje semanal/i }).waitFor();

  const skyRow = dPage.locator('tr', { hasText: 'sky-e2e@example.test' }).first();
  const nammiRow = dPage.locator('tr', { hasText: 'nammi-e2e@example.test' }).first();
  await nammiRow.locator('input[inputmode="numeric"]').fill('6600');
  await skyRow.locator('input[inputmode="numeric"]').fill('18000');
  await dPage.getByRole('button', { name: /Guardar.*kilometraje/i }).click();
  await skyRow.getByText(/no puede ser menor/i).waitFor({ timeout: 15_000 });
  await clipShot(dPage, path.join(OUT, 'v3-analista-kilometraje.png'), 1400);

  await nammiRow.getByRole('button', { name: /Historial/i }).click();
  await dPage.getByText('Marcar mantenimiento hecho').waitFor({ timeout: 10_000 });
  await clipShot(dPage, path.join(OUT, 'v3-analista-historial.png'), 1400);

  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});