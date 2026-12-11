const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const results = [];
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });
  try {
    await page.goto('https://irwnsyh109.github.io/soppulse-id/?smoke=' + Date.now(), { waitUntil: 'domcontentloaded', timeout: 60000 });
    let deployed = false;
    for (let attempt = 0; attempt < 12; attempt++) {
      const marker = await page.locator('meta[name="soppulse-build"]').getAttribute('content').catch(() => null);
      if (marker === '2026-12-10-p1-shift-management-02') { deployed = true; break; }
      await page.waitForTimeout(10000);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    }
    if (!deployed) throw new Error('Build marker 2026-12-10-p1-shift-management-02 belum tersedia di GitHub Pages setelah 2 menit.');
    await page.waitForTimeout(800);
    const landing = page.locator('#role-landing');
    results.push({ test: 'landing-visible', pass: await landing.isVisible() });
    await page.locator('[data-role-action="employee"]').tap({ timeout: 10000 });
    await page.waitForTimeout(500);
    results.push({ test: 'employee-role-tap', pass: !(await landing.isVisible()) && await page.locator('#emp-gate').isVisible() });
    results.push({ test: 'employee-gate-message-visible', pass: await page.locator('#emp-gate-msg').isVisible() });
    results.push({ test: 'global-inline-handlers-registered', pass: await page.evaluate(() => typeof window.showEmpSignup === 'function' && typeof window.doLogin === 'function' && typeof window.setMode === 'function') });
    await page.goto('https://irwnsyh109.github.io/soppulse-id/?role=spv&smoke=' + Date.now(), { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(1200);
    results.push({ test: 'spv-pin-modal-visible', pass: await page.locator('#spv-pin-modal').isVisible() });
    results.push({ test: 'spv-name-input-enabled', pass: await page.locator('#spv-name-input').isEnabled() });
    results.push({ test: 'spv-pin-input-enabled', pass: await page.locator('#spv-pin-input').isEnabled() });
    await page.locator('#spv-pin-modal button[onclick="closePinModal()"]').first().tap();
    await page.waitForTimeout(200);
    results.push({ test: 'spv-cancel-returns-to-role-landing', pass: await page.locator('#role-landing').isVisible() });
    const visibleOverlay = await page.evaluate(() => {
      const els = [...document.querySelectorAll('body *')].filter(e => {
        const s = getComputedStyle(e), r = e.getBoundingClientRect();
        return (s.position === 'fixed' || s.position === 'absolute') && s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.01 && r.width > innerWidth * .9 && r.height > innerHeight * .9 && Number(s.zIndex) >= 80;
      }).map(e => ({ id: e.id, cls: String(e.className).slice(0,100), z: getComputedStyle(e).zIndex, pe: getComputedStyle(e).pointerEvents }));
      return els;
    });
    results.push({ test: 'fullscreen-overlays', details: visibleOverlay });
  } catch (e) {
    results.push({ test: 'runner-exception', pass: false, error: e.message });
  }
  console.log(JSON.stringify({ results, errors }, null, 2));
  await browser.close();
  if (results.some(r => r.pass === false) || errors.some(e => e.startsWith('PAGEERROR'))) process.exit(1);
})();
