#!/usr/bin/env node
/**
 * Capturas de Mantenimientos contra API real (sin mocks).
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = process.env.E2E_API_BASE ?? 'http://127.0.0.1:4010';
const BASE = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4173';
const PASS = process.env.E2E_MAINT_PASSWORD ?? 'E2eTestPass1!';
const OUT =
  process.env.MAINTENANCE_SCREEN_DIR ??
  path.resolve(
    __dirname,
    '../../../../Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-964fd83a-7828-41af-a3ba-7114e378df06/files/media/mantenimientos',
  );

async function login(email) {
  const res = await fetch(`${API_BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASS }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `login ${email}`);
  return {
    token: data.token,
    session: {
      user: {
        id: data.id,
        email: data.email,
        userType: data.userType,
        phone: data.phone ?? null,
        createdAt: data.createdAt,
      },
      expiresAt: Date.now() + 86400000,
    },
  };
}

async function injectSession(page, session, token) {
  await page.addInitScript(
    ({ sess, tok }) => {
      const raw = JSON.stringify(sess);
      localStorage.setItem('atooUserSession', raw);
      sessionStorage.setItem('atooUserSession', raw);
      localStorage.setItem('atoo_access_token', tok);
      sessionStorage.setItem('atoo_access_token', tok);
      localStorage.setItem('atooPushActivated', '1');
    },
    { sess: session, tok: token },
  );
}

async function captureMaintenance(page, file, isMobile) {
  const maintenanceResponse = page.waitForResponse(
    (res) => res.url().includes('/client/maintenance') && res.status() === 200,
    { timeout: 45_000 },
  );
  await page.goto(`${BASE}/dashboard?view=maintenance`, { waitUntil: 'domcontentloaded' });
  try {
    await maintenanceResponse;
  } catch {
    console.error('URL actual:', page.url());
    console.error('Texto visible (recorte):', (await page.locator('body').innerText()).slice(0, 800));
    throw new Error('No hubo respuesta 200 de /client/maintenance');
  }
  await page.getByRole('heading', { name: 'Mantenimientos' }).waitFor({ timeout: 45_000 });

  if (isMobile) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(400);
    const software = page.getByText('Software del vehículo', { exact: false });
    await software.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
  }

  const outPath = path.join(OUT, file);
  await page.screenshot({ path: outPath, fullPage: true });
  console.log('wrote', outPath);
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();

  const scenarios = [
    { file: 'nammi-mobile.png', email: 'nammi-e2e@example.test', device: devices['iPhone 13'] },
    { file: 'nammi-desktop.png', email: 'nammi-e2e@example.test', device: null },
    { file: 'sky-mobile.png', email: 'sky-e2e@example.test', device: devices['iPhone 13'] },
    { file: 'sky-desktop.png', email: 'sky-e2e@example.test', device: null },
    {
      file: 'sin-kilometraje-mobile.png',
      email: 'nokm-e2e@example.test',
      device: devices['iPhone 13'],
    },
    {
      file: 'sin-kilometraje-desktop.png',
      email: 'nokm-e2e@example.test',
      device: null,
    },
  ];

  for (const s of scenarios) {
    const { token, session } = await login(s.email);
    const context = await browser.newContext(
      s.device ? { ...s.device } : { viewport: { width: 1280, height: 900 } },
    );
    const page = await context.newPage();
    await injectSession(page, session, token);
    await captureMaintenance(page, s.file, Boolean(s.device));
    await context.close();
  }

  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});