#!/usr/bin/env node
/**
 * Capturas de la sección Mantenimientos (API mockeada, sin prod).
 * Uso: npm run preview & node scripts/capture-maintenance-screens.mjs
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4173';
const OUT =
  process.env.MAINTENANCE_SCREEN_DIR ??
  path.resolve(
    __dirname,
    '../../../Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-964fd83a-7828-41af-a3ba-7114e378df06/files/media/mantenimientos',
  );

const DISCLAIMER =
  'Esta es una guía basada en manuales del fabricante de otros mercados. El taller autorizado de atoo confirma qué toca en tu vehículo y cuándo agendar.';

function nammiDashboard(overrides = {}) {
  return {
    planId: 'NAMMI01',
    vehicleName: 'Dongfeng Nammi',
    deliveredAtIso: '2025-06-01T12:00:00.000Z',
    disclaimer: DISCLAIMER,
    needsDeliveryDate: false,
    needsOdometer: false,
    latestOdometerKm: 4200,
    latestOdometerRecordedAtIso: '2025-12-20T12:00:00.000Z',
    next: {
      title: 'Primera revisión',
      action: 'Primera revisión general.',
      dueByKm: 5000,
      dueByDateIso: null,
      trigger: 'km',
      kmRemaining: 800,
      daysRemaining: null,
      overdue: false,
      visitId: 'nammi-v-5000',
    },
    visits: [
      {
        id: 'nammi-v-5000',
        title: 'Primera revisión',
        summary: 'Primera revisión general.',
        targetKm: 5000,
        targetDateIso: null,
        status: 'upcoming',
        completedAtIso: null,
      },
    ],
    components: [
      {
        id: 'liquido-frenos',
        title: 'Líquido de frenos',
        action: 'Cambiar líquido de frenos.',
        intervalLabel: 'Cada 40.000 km o 48 meses (lo que ocurra primero)',
        intensiveNote: 'Cada 20.000 km o 12 meses con uso intensivo.',
      },
      {
        id: 'software',
        title: 'Software del vehículo',
        action: 'Pedir revisión de actualizaciones en cada visita.',
        intervalLabel: 'Revisar en cada visita',
        intensiveNote: null,
      },
    ],
    recentEvents: [],
    ...overrides,
  };
}

function skyDashboard() {
  return nammiDashboard({
    planId: 'SKYEV01',
    vehicleName: 'Dongfeng Aeolus Sky EV 01',
    latestOdometerKm: 14000,
    next: {
      title: '15.000 km o 9 meses',
      action: 'Cambiar filtro de cabina y revisar balanceo.',
      dueByKm: 15000,
      dueByDateIso: '2026-03-01T12:00:00.000Z',
      trigger: 'either',
      kmRemaining: 1000,
      daysRemaining: 45,
      overdue: false,
      visitId: 'sky-v-15000',
    },
    visits: [
      {
        id: 'sky-v-5000',
        title: '5.000 km o 3 meses',
        summary: 'Primera revisión.',
        targetKm: 5000,
        targetDateIso: '2025-09-01T12:00:00.000Z',
        status: 'completed',
        completedAtIso: '2025-08-28T12:00:00.000Z',
      },
      {
        id: 'sky-v-15000',
        title: '15.000 km o 9 meses',
        summary: 'Cambiar filtro de cabina y revisar balanceo.',
        targetKm: 15000,
        targetDateIso: '2026-03-01T12:00:00.000Z',
        status: 'upcoming',
        completedAtIso: null,
      },
    ],
  });
}

function noOdometerDashboard() {
  return nammiDashboard({
    latestOdometerKm: null,
    latestOdometerRecordedAtIso: null,
    needsOdometer: true,
    next: null,
  });
}

const session = {
  user: {
    id: 'scr-user',
    email: 'piloto@example.test',
    userType: 'USER',
    phone: null,
    createdAt: new Date().toISOString(),
  },
  expiresAt: Date.now() + 86400000,
};

async function mockApi(page, maintenance) {
  const profile = {
    id: session.user.id,
    email: session.user.email,
    firstName: 'Piloto',
    lastName: 'Demo',
    displayName: 'Piloto Demo',
    initials: 'PD',
    address: '',
    idDocumentNumber: '900000001',
    phone: '',
  };

  await page.route('**/api/v1/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/auth/me')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...session.user, token: 'mock-token-screens' }),
      });
    }
    if (url.includes('/client-access')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          phase: 'dashboard',
          hasVehicleDelivered: true,
          applicationStatus: 'APPROVED',
          deliveryStatus: 'DELIVERED',
          message: '',
        }),
      });
    }
    if (url.includes('/profile')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(profile),
      });
    }
    if (url.includes('/client/maintenance')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ maintenance }),
      });
    }
    if (
      url.includes('/client/payments/summary') ||
      url.includes('/payment-summary') ||
      url.includes('/notifications')
    ) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          url.includes('payments')
            ? {
                weeklyPaymentCop: 900000,
                planWeeks: 260,
                paymentStatus: 'current',
                totalPaidCop: 0,
                history: [],
              }
            : { unreadCount: 0, items: [] },
        ),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
}

async function shot(page, name) {
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, fullPage: true });
  console.log('wrote', file);
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();

  const scenarios = [
    { file: 'nammi-mobile.png', maintenance: nammiDashboard(), device: devices['iPhone 13'] },
    { file: 'nammi-desktop.png', maintenance: nammiDashboard(), device: null },
    { file: 'sky-mobile.png', maintenance: skyDashboard(), device: devices['iPhone 13'] },
    { file: 'sky-desktop.png', maintenance: skyDashboard(), device: null },
    {
      file: 'sin-kilometraje-mobile.png',
      maintenance: noOdometerDashboard(),
      device: devices['iPhone 13'],
    },
    {
      file: 'sin-kilometraje-desktop.png',
      maintenance: noOdometerDashboard(),
      device: null,
    },
  ];

  for (const s of scenarios) {
    const context = await browser.newContext(s.device ? { ...s.device } : { viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript((sess) => {
      localStorage.setItem('atooUserSession', JSON.stringify(sess));
      localStorage.setItem('atooAuthToken', 'mock-token-screens');
    }, session);
    await mockApi(page, s.maintenance);
    await page.goto(`${BASE}/dashboard?view=maintenance`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Mantenimientos' }).waitFor({ timeout: 15000 });
    await shot(page, s.file);
    await context.close();
  }

  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});