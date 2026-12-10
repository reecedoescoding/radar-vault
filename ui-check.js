// Behaviour checks for index.html (R1-R10). Run: node ui-check.js
// Needs Playwright (require('playwright')). Uses a fixed clock so deadline maths is stable.
// R10 compares the `const DATA` line with git HEAD, so run it BEFORE committing a data change.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'index.html');
const URL = 'file://' + FILE;
const NOW = '2026-12-10T12:00:00Z';
const results = [];
const check = (id, name, ok, detail = '') => {
  results.push({ id, name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${name}${ok ? '' : detail ? '  -> ' + detail : ''}`);
};

const dataLine = (s) => s.split('\n').find((l) => l.startsWith('const DATA = '));

(async () => {
  const browser = await chromium.launch();
  const open = async (w, h, hash = '') => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(3000);
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
    await page.clock.install({ time: NOW });
    await page.goto(URL + hash);
    return page;
  };
  const names = (page) => page.$$eval('.item .nm', (els) => els.map((e) => e.textContent.trim()));

  // ---- R10: data line untouched + no console errors in any view
  try {
    const head = execSync('git show HEAD:index.html', { cwd: __dirname, maxBuffer: 1 << 26 }).toString();
    check('R10', 'DATA line identical to git HEAD', dataLine(head) === dataLine(fs.readFileSync(FILE, 'utf8')));
  } catch (e) {
    check('R10', 'DATA line identical to git HEAD', false, String(e));
  }
  const d = await open(1280, 900);
  const views = ['Overview', 'All', 'Top pick', 'GitHub', 'Skills', 'X tools', 'Conferences', 'News', 'Briefings'];
  for (const v of views) {
    await d.evaluate((v) => (location.hash = 'view=' + encodeURIComponent(v)), v);
    await d.waitForTimeout(30);
  }
  check('R10', 'no console/page errors across all views', d.errors.length === 0, d.errors.join(' | '));

  // ---- R1: unique, keyboard-operable chips with pressed state
  const chipLabels = await d.$$eval('#chips button', (b) => b.map((x) => x.textContent.trim()));
  check('R1', '5 distinct <button> chips', chipLabels.length === 5 && new Set(chipLabels).size === 5, chipLabels.join(','));
  await d.evaluate(() => (location.hash = 'view=All'));
  await d.focus('#chips button:nth-child(2)');
  await d.keyboard.press('Enter');
  const pressed = await d.$$eval('#chips button[aria-pressed="true"]', (b) => b.length);
  check('R1', 'Enter toggles aria-pressed', pressed === 1, 'pressed=' + pressed);

  // ---- R7: state in URL, survives reload, back button works
  await d.fill('#search', 'agent');
  const hash = await d.evaluate(() => location.hash);
  check('R7', 'hash holds view, tags and query', /view=All/.test(hash) && /tags=/.test(hash) && /q=agent/.test(hash), hash);
  await d.reload();
  const restored = await d.evaluate(() => ({
    q: document.getElementById('search').value,
    p: document.querySelectorAll('#chips button[aria-pressed="true"]').length,
    cur: document.querySelector('#tabs [aria-current]')?.textContent || '',
  }));
  check('R7', 'reload restores query, filter and tab', restored.q === 'agent' && restored.p === 1 && /^All/.test(restored.cur), JSON.stringify(restored));
  await d.evaluate(() => (location.hash = 'view=News'));
  await d.goBack();
  const back = await d.evaluate(() => document.querySelector('#tabs [aria-current]')?.textContent || '');
  check('R7', 'back button returns to previous tab', /^All/.test(back), back);

  // ---- R9: empty state offers Clear filters
  await d.fill('#search', 'zzzznomatch');
  const clear = await d.$('#clear:not([hidden])');
  check('R9', 'empty state shows Clear filters', !!clear);
  if (clear) await clear.click();
  const after = await d.$$eval('.item', (e) => e.length);
  check('R9', 'Clear filters restores items', after > 0, 'items=' + after);

  // ---- R2: conferences by nearest deadline
  await d.evaluate(() => (location.hash = 'view=Conferences'));
  const conf = await d.$$eval('.item', (els) => els.map((e) => ({ n: e.querySelector('.nm').textContent, dl: e.querySelector('.dl')?.textContent || '' })));
  check('R2', 'first conference closes today', /today/i.test(conf[0]?.dl) && /Advances/.test(conf[0]?.n), JSON.stringify(conf.slice(0, 2)));
  check('R2', 'second conference is Civo, 4 days left', /Civo/.test(conf[1]?.n) && /4 days/.test(conf[1]?.dl), JSON.stringify(conf[1]));
  const closedIdx = conf.findIndex((c) => /closed/i.test(c.dl));
  const lastOpen = conf.map((c) => /closes/i.test(c.dl)).lastIndexOf(true);
  check('R2', 'closed items sort after open ones', closedIdx === -1 || closedIdx > lastOpen);

  // ---- R3/R4: card structure, no empty labels, no duplicate badges
  await d.evaluate(() => (location.hash = 'view=All'));
  const bad = await d.$$eval('.item', (els) =>
    els.filter((e) => [...e.querySelectorAll('.lbl')].some((l) => !l.parentElement.textContent.replace(l.textContent, '').trim())).length
  );
  check('R3', 'no label without text', bad === 0, 'cards=' + bad);
  const whatWithWhy = await d.$$eval('.item p', (ps) => ps.filter((p) => /Why for you:/i.test(p.textContent)).length);
  check('R3', '"Why for you:" is split out of What', whatWithWhy === 0, 'count=' + whatWithWhy);
  const dupBadge = await d.$$eval('.item', (els) => els.filter((e) => { const t = [...e.querySelectorAll('.badge')].map((b) => b.textContent.trim().toLowerCase()); return t.includes('top') && t.includes('top pick'); }).length);
  check('R4', 'no Top + Top pick duplicate badges', dupBadge === 0);
  await d.evaluate(() => (location.hash = 'view=GitHub'));
  const catBadges = await d.$$eval('.item .badge.cat', (e) => e.length);
  check('R4', 'category badge hidden inside a category tab', catBadges === 0, 'count=' + catBadges);

  // ---- R5: overview shows each item once
  await d.evaluate(() => (location.hash = ''));
  const ov = await names(d);
  check('R5', 'each item appears once on Overview', ov.length > 0 && new Set(ov).size === ov.length, `${ov.length} cards, ${new Set(ov).size} unique`);
  const panelTitles = await d.$$eval('.panel .sec', (e) => e.map((x) => x.textContent));
  check('R5', 'Overview has a New today panel and a Deadlines panel', panelTitles.some((t) => /New today/i.test(t)) && panelTitles.some((t) => /Deadline/i.test(t)), panelTitles.join('|'));

  // ---- R6: briefings
  await d.evaluate(() => (location.hash = 'view=Briefings'));
  const br = await d.evaluate(() => ({
    links: document.querySelectorAll('.brief a[href^="https://"]').length,
    open: document.querySelector('details.brief')?.open,
    hint: /tap to expand/i.test(document.body.textContent),
    n: document.querySelectorAll('details.brief').length,
  }));
  check('R6', 'briefing URLs are clickable anchors', br.links > 5, JSON.stringify(br));
  check('R6', 'latest briefing open, 4 briefings, no "tap to expand" text', br.open === true && br.n === 4 && !br.hint, JSON.stringify(br));

  // ---- R8: accessibility basics
  await d.evaluate(() => (location.hash = 'view=All'));
  const a11y = await d.evaluate(() => {
    const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const bg = (el) => { while (el) { const c = getComputedStyle(el).backgroundColor; if (!/rgba?\(.*,\s*0\)$/.test(c) && c !== 'transparent') return c; el = el.parentElement; } return 'rgb(15,17,23)'; };
    const ratio = (el) => { const a = lum(getComputedStyle(el).color), b = lum(bg(el)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
    const sels = ['#tabs [aria-current]', '#tabs button:not([aria-current])', '.item p', '.item a', '.item .meta', '.badge[class*="tag-Top"]', '.badge[class*="tag-Try"]', '.badge[class*="tag-Discuss"]', '.badge[class*="tag-Watch"]', '.badge[class*="tag-Ignore"]', '#chips button:not([aria-pressed="true"])', '.sec small', '#search'];
    const low = [];
    for (const s of sels) { const el = document.querySelector(s); if (el && ratio(el) < 4.5) low.push(s + '=' + ratio(el).toFixed(2)); }
    const meta = document.querySelector('.item .meta');
    return { low, metaPx: meta ? parseFloat(getComputedStyle(meta).fontSize) : 0 };
  });
  check('R8', 'text contrast >= 4.5:1 on sampled elements', a11y.low.length === 0, a11y.low.join(', '));
  check('R8', 'meta text >= 12px', a11y.metaPx >= 12, 'px=' + a11y.metaPx);
  await d.evaluate(() => document.activeElement && document.activeElement.blur());
  await d.keyboard.press('Tab');
  const focus = await d.evaluate(() => { const s = getComputedStyle(document.activeElement); return { tag: document.activeElement.tagName, w: parseFloat(s.outlineWidth), st: s.outlineStyle }; });
  check('R8', 'first Tab stop is a visible-focus control', focus.tag !== 'BODY' && focus.st !== 'none' && focus.w > 0, JSON.stringify(focus));
  await d.context().close();

  // ---- R9: compact mobile header
  const m = await open(390, 800);
  const hh = await m.$eval('header', (h) => h.getBoundingClientRect().height);
  check('R9', 'mobile sticky header under 120px', hh < 120, 'height=' + Math.round(hh));
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  check('R9', 'no horizontal page overflow at 390px', !overflow);
  check('R10', 'no console errors on mobile', m.errors.length === 0, m.errors.join(' | '));
  await m.context().close();

  // ---- Audit regressions (a11y + polish)
  const a = await open(1280, 900);
  await a.focus('#tabs button:nth-child(2)');
  await a.keyboard.press('Enter');
  const kf = await a.evaluate(() => document.activeElement.closest('#tabs') ? 'tabs' : document.activeElement.tagName);
  check('R8', 'keyboard focus stays on the tab bar after activating a tab', kf === 'tabs', 'focus=' + kf);
  const hv = ['', '#view=All', '#view=GitHub', '#view=Conferences', '#view=Briefings'];
  const skips = [];
  for (const h of hv) {
    await a.evaluate((h) => (location.hash = h), h);
    const lv = await a.$$eval('h1,h2,h3,h4,h5,h6', (hs) => hs.map((x) => +x.tagName[1]));
    for (let i = 1; i < lv.length; i++) if (lv[i] - lv[i - 1] > 1) skips.push(`${h || 'Overview'}: h${lv[i - 1]}->h${lv[i]}`);
  }
  check('R8', 'heading levels never skip downward', skips.length === 0, skips.slice(0, 3).join('; '));
  await a.evaluate(() => (location.hash = 'view=GitHub'));
  const lk = await a.$$eval('.item .act a', (as) => as.filter((x) => x.hasAttribute('aria-label')).length);
  check('R8', 'link names contain their visible text (no aria-label override)', lk === 0, 'overrides=' + lk);
  const ph = await a.evaluate(() => {
    const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const s = document.getElementById('search');
    const f = lum(getComputedStyle(s, '::placeholder').color), b = lum(getComputedStyle(s).backgroundColor);
    return (Math.max(f, b) + 0.05) / (Math.min(f, b) + 0.05);
  });
  check('R8', 'search placeholder contrast >= 4.5:1', ph >= 4.5, ph.toFixed(2));
  const noise = await a.$$eval('.meta', (m) => m.filter((x) => /Seen 1/.test(x.textContent)).length);
  check('R3', 'single-sighting items do not say "Seen 1×"', noise === 0, 'count=' + noise);
  await a.evaluate(() => (location.hash = ''));
  const ag = await a.evaluate(() => ({ rows: document.querySelectorAll('.agenda .item time[datetime]').length, gap: Math.round(document.querySelector('.glance').getBoundingClientRect().top - document.getElementById('chips').getBoundingClientRect().bottom) }));
  check('R5', 'Overview shows a dated agenda of deadlines', ag.rows >= 3, JSON.stringify(ag));
  check('R9', 'no dead gap between filters and Overview content (<= 24px)', ag.gap <= 24, 'gap=' + ag.gap);
  await a.context().close();

  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
