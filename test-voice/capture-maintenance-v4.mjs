#!/usr/bin/env node
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = process.env.E2E_API_BASE ?? 'http://127.0.0.1:4010';
const BASE = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4173';
const PASS = process.env.E2E_MAINT_PASSWORD ?? 'E2eTestPass1!';
const NAMMI_USER = 'USR-E2E-NAMMI';
const MAX_H = 3200;
const OUT =
  process.env.MAINTENANCE_SCREEN_DIR ??
  path.resolve(
    __dirname,
    '../../../../Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-964fd83a-7828-41af-a3ba-7114e378df06/files/media/mantenimientos',
  );

const HIDE_ASSISTANT_CSS = '[data-atoo-assistant-bar]{display:none!important}';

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

async function analystGet(token, pathSuffix) {
  const res = await fetch(`${API_BASE}${pathSuffix}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `${pathSuffix} ${res.status}`);
  return data;
}

async function analystPost(token, pathSuffix, body) {
  const res = await fetch(`${API_BASE}${pathSuffix}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error ?? `${pathSuffix} ${res.status}`);
  }
}

async function latestOdometerReading(token, userId) {
  const data = await analystGet(token, `/api/v1/analyst/maintenance/odometer/history/${userId}`);
  return data.history?.find((r) => !r.voidedAtIso) ?? null;
}

async function ensureOdometerKm(token, userId, targetKm) {
  for (let step = 0; step < 8; step++) {
    const latest = await latestOdometerReading(token, userId);
    const current = latest?.odometerKm ?? null;
    if (current === targetKm) return;
    const reading = { userId, odometerKm: targetKm };
    if (current != null && targetKm < current) {
      if (!latest?.id) throw new Error('Sin lectura vigente para corregir');
      reading.correctsReadingId = latest.id;
      reading.voidReason = 'Ajuste escenario captura mantenimientos v4';
    } else if (current != null && targetKm > current) {
      // subida normal
    } else if (current == null) {
      // primera lectura
    }
    const res = await fetch(`${API_BASE}/api/v1/analyst/maintenance/odometer/batch`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ readings: [reading] }),
    });
    const body = await res.json().catch(() => ({}));
    const row = body.results?.[0];
    if (!row?.ok) {
      if (row?.code === 'ODOMETER_DECREASE' && step < 7) continue;
      throw new Error(row?.error ?? body.error ?? `batch ${res.status}`);
    }
  }
  throw new Error(`No se pudo fijar ${targetKm} km tras varios pasos`);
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

async function hideAssistant(page) {
  await page.addStyleTag({ content: HIDE_ASSISTANT_CSS });
}

async function clipShot(page, filePath, width) {
  await hideAssistant(page);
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

async function assertPngOk(filePath, label) {
  const buf = await readFile(filePath);
  if (buf.length < 8_000) throw new Error(`PNG demasiado pequeño: ${filePath}`);
  console.log('ok', path.basename(filePath), label);
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const analyst = await apiLogin('analyst-e2e@example.test');
  const mobileW = devices['iPhone 13'].viewport.width;

  await ensureOdometerKm(analyst.token, NAMMI_USER, 12000);

  const browser = await chromium.launch();
  const mobileContext = await browser.newContext({ ...devices['iPhone 13'] });
  const mPage = await mobileContext.newPage();

  await injectSession(mPage, await apiLogin('nammi-e2e@example.test'));
  await mPage.goto(`${BASE}/dashboard?view=maintenance`, { waitUntil: 'domcontentloaded' });
  await mPage.getByRole('heading', { name: 'Vencidos' }).waitFor({ timeout: 45_000 });
  const vencidosSection = mPage.locator('section').filter({
    has: mPage.getByRole('heading', { name: 'Vencidos' }),
  });
  await vencidosSection.locator('li').nth(1).waitFor();
  await mPage.getByText('Se acerca').waitFor();
  await mPage.getByText('20.000 km').first().waitFor();
  const vencidoPath = path.join(OUT, 'v4-cliente-vencido.png');
  await clipShot(mPage, vencidoPath, mobileW);
  await assertPngOk(vencidoPath, '2 vencidos + Se acerca');

  await ensureOdometerKm(analyst.token, NAMMI_USER, 8500);
  await analystPost(analyst.token, '/api/v1/analyst/maintenance/record', {
    userId: NAMMI_USER,
    planItemKey: 'nammi-v-5000',
    performedAt: '2025-10-01T12:00:00.000Z',
    odometerKm: 5100,
    notes: 'Primera revisión confirmada en taller',
  });

  await mPage.goto(`${BASE}/dashboard?view=maintenance`, { waitUntil: 'networkidle' });
  await mPage.getByText('Ya hechos').waitFor({ timeout: 45_000 });
  await mPage.getByText('Primera revisión').first().waitFor();
  await mPage.getByText('Se acerca').waitFor();
  await mPage.getByText(/Faltan .* km/i).waitFor();
  await mPage.getByText('Los que faltan').waitFor();
  const alDiaPath = path.join(OUT, 'v4-cliente-al-dia.png');
  await clipShot(mPage, alDiaPath, mobileW);
  await assertPngOk(alDiaPath, 'Ya hechos + Se acerca + Los que faltan');
  await mobileContext.close();

  const desktop = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const dPage = await desktop.newPage();
  await injectSession(dPage, analyst);
  await dPage.goto(`${BASE}/analista?view=weekly-odometer`, { waitUntil: 'domcontentloaded' });
  await dPage.getByRole('heading', { name: /Kilometraje semanal/i }).waitFor();

  const skyRow = dPage.locator('tr', { hasText: 'sky-e2e@example.test' }).first();
  const nammiRow = dPage.locator('tr', { hasText: 'nammi-e2e@example.test' }).first();
  await nammiRow.locator('input[inputmode="numeric"]').fill('8600');
  await skyRow.locator('input[inputmode="numeric"]').fill('14000');
  await dPage.getByRole('button', { name: /Guardar.*kilometraje/i }).click();
  await skyRow.getByText(/no puede ser menor/i).waitFor({ timeout: 15_000 });
  await dPage.getByText(/Guardados 1 de 2/i).waitFor({ timeout: 15_000 });
  const analistaPath = path.join(OUT, 'v4-analista-kilometraje.png');
  await clipShot(dPage, analistaPath, 1400);
  await assertPngOk(analistaPath, 'batch parcial 1 de 2');

  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});