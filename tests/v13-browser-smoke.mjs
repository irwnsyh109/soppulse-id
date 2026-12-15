import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const baseUrl = process.env.SOPPULSE_V13_URL || 'http://127.0.0.1:4173/index.html';
const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const viewport of [
    { width: 360, height: 800, label: 'small-phone' },
    { width: 390, height: 844, label: 'phone' },
    { width: 768, height: 1024, label: 'tablet' },
    { width: 1280, height: 900, label: 'desktop' }
  ]) {
    const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.width < 600, hasTouch: viewport.width < 600 });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(baseUrl + '?browser-smoke=' + viewport.label, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('#role-landing').waitFor({ state: 'visible', timeout: 15000 });

    const landingLayout = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      height: document.documentElement.clientHeight
    }));
    assert.ok(landingLayout.scrollWidth <= landingLayout.width + 1,
      viewport.label + ': landing must not overflow horizontally');

    await page.locator('[data-role-action="employee"]').click();
    await page.locator('#emp-gate').waitFor({ state: 'visible', timeout: 5000 });
    const employeeLayout = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth
    }));
    assert.ok(employeeLayout.scrollWidth <= employeeLayout.width + 1,
      viewport.label + ': employee gate must not overflow horizontally');

    await page.goto(baseUrl + '?role=spv&browser-smoke=' + viewport.label, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('#role-landing').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('#spv-pin-modal').isVisible(), false,
      viewport.label + ': privileged role URL must never bypass the landing/login screen');
    assert.equal(new URL(page.url()).searchParams.has('role'), false,
      viewport.label + ': stale privileged role query must be cleared');

    if (pageErrors.length) failures.push({ viewport: viewport.label, pageErrors });
    await page.close();
  }
} catch (error) {
  failures.push({ error: error.stack || error.message });
} finally {
  await browser.close();
}
if (failures.length) {
  console.error(JSON.stringify({ ok: false, failures }, null, 2));
  process.exit(1);
}
console.log('PASS: v13 landing, employee gate, SPV modal, and horizontal overflow at 360/390/768/1280px.');
