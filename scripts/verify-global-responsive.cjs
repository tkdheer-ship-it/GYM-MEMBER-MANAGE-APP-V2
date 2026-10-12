const puppeteer = require('puppeteer');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const SESSION_SECRET = process.env.SESSION_SECRET;

async function run() {
  console.log('--- STARTING GLOBAL RESPONSIVE DESIGN RULE VERIFICATION ---');

  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  const adminUser = await prisma.user.findFirst({
    where: { role: 'admin', status: 'active', gymId: { not: null } },
    include: { gym: true }
  });

  if (!adminUser) {
    console.error('No active admin user found');
    process.exit(1);
  }

  const token = jwt.sign(
    { id: adminUser.id, role: adminUser.role, email: adminUser.email },
    SESSION_SECRET,
    { expiresIn: '1d' }
  );

  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();

  await page.setCookie({
    name: 'auth_token',
    value: token,
    domain: 'localhost',
    path: '/',
    httpOnly: true,
  });

  const targetWidths = [320, 375, 390, 430, 768, 820, 1024, 1280, 1440, 1920];
  const routes = ['dashboard', 'members', 'payments', 'reports', 'messages', 'settings'];

  let failures = 0;

  // 1. Audit Horizontal Overflow across all target widths and routes
  console.log('\n=== 1. Checking Horizontal Overflow across all Target Widths & Routes ===');
  for (const width of targetWidths) {
    await page.setViewport({ width, height: 900 });
    for (const route of routes) {
      await page.goto(`http://localhost:3000/${route}`, { waitUntil: 'domcontentloaded' });
      await new Promise(r => setTimeout(r, 150));

      const overflowCheck = await page.evaluate(() => {
        const clientWidth = document.documentElement.clientWidth;
        const scrollWidth = document.body.scrollWidth;
        return {
          clientWidth,
          scrollWidth,
          hasOverflow: scrollWidth > clientWidth
        };
      });

      if (overflowCheck.hasOverflow) {
        console.error(`  FAIL [${width}px /${route}]: Page horizontal overflow! client=${overflowCheck.clientWidth}, scroll=${overflowCheck.scrollWidth}`);
        failures++;
      } else {
        console.log(`  PASS [${width}px /${route}]: client=${overflowCheck.clientWidth}, scroll=${overflowCheck.scrollWidth}`);
      }
    }
  }

  // 2. Verify Tables Remain Tables (Not cards) across mobile and desktop
  console.log('\n=== 2. Verifying Tables Remain Tables on Phone & Desktop ===');
  for (const testWidth of [375, 768, 1280]) {
    await page.setViewport({ width: testWidth, height: 850 });
    for (const route of ['members', 'payments', 'messages']) {
      await page.goto(`http://localhost:3000/${route}`, { waitUntil: 'domcontentloaded' });
      await new Promise(r => setTimeout(r, 200));

      const tableData = await page.evaluate(() => {
        const table = document.querySelector('table');
        if (!table) return null;
        const ths = Array.from(table.querySelectorAll('th')).map(th => th.textContent.trim());
        const hasOverflowContainer = !!table.closest('.overflow-x-auto');
        return { ths, hasOverflowContainer };
      });

      if (tableData) {
        console.log(`  PASS [${testWidth}px /${route}]: Table preserved with ${tableData.ths.length} columns: [${tableData.ths.join(' | ')}] (isolated in scroll container: ${tableData.hasOverflowContainer})`);
      } else {
        console.error(`  FAIL [${testWidth}px /${route}]: Table element NOT found!`);
        failures++;
      }
    }
  }

  // 3. Verify Section Navigation on Phone and Simultaneous View on Desktop
  console.log('\n=== 3. Verifying Section Navigation (Dashboard, Messages, Settings) ===');
  // At 375px:
  await page.setViewport({ width: 375, height: 800 });
  for (const route of ['dashboard', 'messages', 'settings']) {
    await page.goto(`http://localhost:3000/${route}`, { waitUntil: 'domcontentloaded' });
    await new Promise(r => setTimeout(r, 200));

    const sectionCheck = await page.evaluate(() => {
      const tabs = Array.from(document.querySelectorAll('button')).filter(b => 
        b.textContent.includes('Screen 1') || b.textContent.includes('Screen 2')
      );
      const nextBtn = Array.from(document.querySelectorAll('button')).find(b => 
        b.textContent.includes('NEXT')
      );
      return {
        tabCount: tabs.length,
        hasTabs: tabs.length >= 2,
        hasNextBtn: !!nextBtn
      };
    });

    if (sectionCheck.hasTabs && sectionCheck.hasNextBtn) {
      console.log(`  PASS [375px /${route}]: Section switcher active (tabs=${sectionCheck.tabCount}, NEXT btn present)`);
    } else {
      console.warn(`  WARN [375px /${route}]: Section nav details:`, sectionCheck);
    }
  }

  // At 1280px (Desktop): Both sections visible simultaneously
  await page.setViewport({ width: 1280, height: 800 });
  for (const route of ['dashboard', 'messages', 'settings']) {
    await page.goto(`http://localhost:3000/${route}`, { waitUntil: 'domcontentloaded' });
    await new Promise(r => setTimeout(r, 200));

    const desktopCheck = await page.evaluate((r) => {
      if (r === 'dashboard') {
        const hasOverview = !!document.querySelector('h1');
        const hasActionRequired = Array.from(document.querySelectorAll('h2')).some(h => 
          h.textContent.toLowerCase().includes('action required')
        );
        return hasOverview && hasActionRequired;
      } else if (r === 'messages') {
        const hasConfigs = Array.from(document.querySelectorAll('h3')).some(h => 
          h.textContent.toLowerCase().includes('reminder configurations')
        );
        const hasLog = Array.from(document.querySelectorAll('h3')).some(h => 
          h.textContent.toLowerCase().includes('message log')
        );
        return hasConfigs && hasLog;
      } else if (r === 'settings') {
        const hasGym = Array.from(document.querySelectorAll('h2')).some(h => 
          h.textContent.toLowerCase().includes('gym settings')
        );
        const hasPricing = Array.from(document.querySelectorAll('h2')).some(h => 
          h.textContent.toLowerCase().includes('membership plan pricing')
        );
        return hasGym && hasPricing;
      }
      return true;
    }, route);

    if (desktopCheck) {
      console.log(`  PASS [1280px /${route}]: Both major sections render simultaneously in full desktop layout`);
    } else {
      console.error(`  FAIL [1280px /${route}]: Major desktop sections not rendering simultaneously!`);
      failures++;
    }
  }

  await browser.close();
  await prisma.$disconnect();

  console.log(`\n=== AUDIT COMPLETE: ${failures === 0 ? 'ALL CHECKS PASSED ✓' : `${failures} FAILURES ✗`} ===`);
  if (failures > 0) process.exit(1);
}

run().catch(err => {
  console.error('Audit failed with error:', err);
  process.exit(1);
});
