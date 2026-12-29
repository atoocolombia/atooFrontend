#!/usr/bin/env node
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

async function main() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();

  const { token, session } = await login('nammi-e2e@example.test');
  const mobile = await browser.newContext({ ...devices['iPhone 13'] });
  const mPage = await mobile.newPage();
  await injectSession(mPage, session, token);
  await mPage.goto(`${BASE}/dashboard?view=maintenance`, { waitUntil: 'domcontentloaded' });
  await mPage.getByRole('heading', { name: 'Mantenimientos' }).waitFor({ timeout: 45_000 });
  await mPage.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await mPage.waitForTimeout(400);
  const clientPath = path.join(OUT, 'v2-client-mobile.png');
  await mPage.screenshot({ path: clientPath, fullPage: true });
  console.log('wrote', clientPath);
  await mobile.close();

  const { token: aTok, session: aSess } = await login('analyst-e2e@example.test');
  const desktop = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const dPage = await desktop.newPage();
  await injectSession(dPage, aSess, aTok);
  await dPage.goto(`${BASE}/analista?view=weekly-odometer`, { waitUntil: 'domcontentloaded' });
  await dPage.getByRole('heading', { name: /Kilometraje semanal/i }).waitFor({ timeout: 45_000 });
  const analystPath = path.join(OUT, 'v2-analyst-desktop.png');
  await dPage.screenshot({ path: analystPath, fullPage: true });
  console.log('wrote', analystPath);
  await desktop.close();

  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});