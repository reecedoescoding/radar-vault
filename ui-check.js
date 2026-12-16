// Behaviour checks for index.html (R1-R10, ASK, GEMS). Run: node ui-check.js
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

// Composites translucent backgrounds (glass surfaces) before computing WCAG contrast.
const CONTRAST_LIB = `(() => {
  const parse = (c) => { let m = c.match(/^color\\(srgb ([\\d.e+-]+) ([\\d.e+-]+) ([\\d.e+-]+)(?: \\/ ([\\d.e+-]+))?\\)/); if (m) return [m[1] * 255, m[2] * 255, m[3] * 255, m[4] == null ? 1 : +m[4]]; m = c.match(/[\\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] == null ? 1 : m[3]]; };
  const over = (t, b) => [t[0] * t[3] + b[0] * (1 - t[3]), t[1] * t[3] + b[1] * (1 - t[3]), t[2] * t[3] + b[2] * (1 - t[3]), 1];
  const bgOf = (el) => { const L = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3] > 0) L.push(c); if (c[3] >= 1) break; } let base = L.length && L[L.length - 1][3] >= 1 ? L.pop() : parse(getComputedStyle(document.documentElement).backgroundColor); while (L.length) base = over(L.pop(), base); return base; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  window.__ratio = (el, pseudo) => { const bg = bgOf(el); const fg = over(parse(getComputedStyle(el, pseudo).color), bg); const a = lum(fg), b = lum(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  window.__low = (sels) => { const low = []; for (const s of sels) for (const el of document.querySelectorAll(s)) { if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue; const r = window.__ratio(el); if (r < 4.5) { low.push(s + '=' + r.toFixed(2)); break; } } return low; };
})();`;
const SAMPLE = ['.greet-sub', '.comp-note', '.sugg', '.disc b', '.disc .d', '.stamp', '.turn-h', '.src .t', '.src small', '.answer', '.answer .muted', '.rel', '.recent-item', '.nav-item', '.nav-item[aria-current]', '.nav-count', '.nav-group-label', '.crumb', '.crumb b', '.updated', '.subtitle', '.item p', '.item a', '.item .meta', '.item .nm', '.badge', '.badge.tag-Top', '.badge.tag-Try', '.badge.tag-Discuss', '.badge.tag-Watch', '.badge.tag-Ignore', '.badge.unv', '.badge.new', '.cat-tag', '.dl.urgent', '.dl.soon', '.dl.later', '.chip:not([aria-pressed="true"])', '.chip[aria-pressed="true"]', '.sec small', '.kpi .micro-label', '.kpi b', '.agenda .sub', '.agenda .nm a', '.when span', '.more', '#count', '#clear', '.brief summary .hl', '.ln', '.ln b'];
const dataLine = (s) => s.split('\n').find((l) => l.startsWith('const DATA = '));

(async () => {
  const browser = await chromium.launch();
  const open = async (w, h, hash = '', scheme) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme || 'dark' });
    const page = await ctx.newPage();
    page.setDefaultTimeout(3000);
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
    await page.clock.install({ time: NOW });
    await page.addInitScript(CONTRAST_LIB);
    await page.goto(URL + hash);
    return page;
  };
  const names = (page) => page.$$eval('.item .nm', (els) => els.map((e) => e.textContent.trim()));

  // ---- ICON: favicon + iOS home-screen icon wiring (file-level checks)
  {
    const html = fs.readFileSync(FILE, 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    const hrefs = [...head.matchAll(/<link[^>]+rel="(icon|apple-touch-icon|manifest)"[^>]*href="([^"]+)"/g)].map((m) => ({ rel: m[1], href: m[2] }));
    const missing = hrefs.filter((h) => !fs.existsSync(path.join(__dirname, h.href))).map((h) => h.href);
    check('ICON', 'head links icon, apple-touch-icon and manifest, and every target file exists', ['icon', 'apple-touch-icon', 'manifest'].every((r) => hrefs.some((h) => h.rel === r)) && missing.length === 0, 'missing=' + missing.join(','));
    const png = (f) => { const b = fs.readFileSync(path.join(__dirname, f)); return { sig: b.slice(1, 4).toString() === 'PNG', w: b.readUInt32BE(16), h: b.readUInt32BE(20), colour: b[25] }; };
    const ai = png('apple-touch-icon.png');
    check('ICON', 'apple-touch-icon.png is 180x180 and opaque (iOS rejects transparency)', ai.sig && ai.w === 180 && ai.h === 180 && ai.colour === 2, JSON.stringify(ai));
    const m = JSON.parse(fs.readFileSync(path.join(__dirname, 'manifest.webmanifest'), 'utf8'));
    const sizes = (m.icons || []).map((i) => i.sizes);
    const mp = (m.icons || []).every((i) => { const d = png(i.src); return i.sizes === d.w + 'x' + d.h; });
    check('ICON', 'manifest: standalone, relative start_url, 192 and 512 icons that match their files', m.display === 'standalone' && m.start_url === './' && sizes.includes('192x192') && sizes.includes('512x512') && mp, JSON.stringify({ d: m.display, s: m.start_url, sizes }));
    check('ICON', 'page declares the iOS web-app title and capability', /apple-mobile-web-app-title" content="Lode"/.test(head) && /apple-mobile-web-app-capable" content="yes"/.test(head));
  }

  // ---- XSRC: X tools cards. Fixture data covers both paths: a verified source link, and no link (search fallback)
  {
    const fx = {
      entries: [
        { name: 'Linked tool (Dec 8)', tag: 'Try', category: 'X tools', first: '2026-12-10', last: '2026-12-10', what: 'Has a verified source.', why: 'Because.', link: 'https://example.com/announcement', days: ['2026-12-10'] },
        { name: 'Unlinked tool (Dec 7)', tag: 'Watch', category: 'X tools', first: '2026-12-10', last: '2026-12-10', what: '', why: '', link: '', days: ['2026-12-10'] },
        { name: 'org/repo', tag: 'Watch', category: 'GitHub', first: '2026-12-10', last: '2026-12-10', what: 'A repo.', why: '', link: '', days: ['2026-12-10'] },
      ],
      briefings: [{ date: '2026-12-10', kind: 'Radar', text: 'AI radar\n\nX tools\n1. Unlinked tool (Dec 7) - Watch; worth tracking for editorial (unverified).\n' }],
    };
    const html = fs.readFileSync(FILE, 'utf8').split('\n').map((l) => (l.startsWith('const DATA') ? 'const DATA = ' + JSON.stringify(fx) + ';' : l)).join('\n');
    const tmp = path.join(require('os').tmpdir(), 'radar-xsrc-fixture.html');
    fs.writeFileSync(tmp, html);
    const x = await open(1280, 900);
    await x.goto('file://' + tmp + '#view=X%20tools');
    await x.waitForTimeout(40);
    const cards = await x.$$eval('article.item', (a) => a.map((c) => ({ name: c.querySelector('.nm').textContent, text: c.textContent, unv: !!c.querySelector('.badge.unv'), links: [...c.querySelectorAll('.act a')].map((l) => ({ h: l.href, n: l.getAttribute('aria-label') || l.textContent })) })));
    const linked = cards.find((c) => /^Linked/.test(c.name)), bare = cards.find((c) => /^Unlinked/.test(c.name));
    check('XSRC', 'card with a verified link shows only the source link, no search stopgap', linked && linked.links.length === 1 && /example\.com\/announcement/.test(linked.links[0].h) && !/No source link/.test(linked.text), JSON.stringify(linked));
    check('XSRC', 'card with no link offers an X search and a web search, labelled as such', bare && bare.links.length === 2 && /x\.com\/search\?q=Unlinked%20tool&/.test(bare.links[0].h) && /google\.com\/search\?q=Unlinked%20tool/.test(bare.links[1].h) && /No source link/.test(bare.text), JSON.stringify(bare));
    check('XSRC', 'unlinked card takes its summary from the briefing and keeps the Unverified badge', bare && /Worth tracking for editorial/.test(bare.text) && bare.unv, JSON.stringify(bare));
    check('XSRC', 'search link names say which item they search for', bare && bare.links.every((l) => /Unlinked tool/.test(l.n)));
    await x.goto('file://' + tmp + '#view=GitHub');
    await x.waitForTimeout(40);
    check('XSRC', 'non-X-tools cards never get search links', (await x.$$eval('article.item .act.srch', (a) => a.length)) === 0);
    check('XSRC', 'no page errors', x.errors.length === 0, x.errors.join(' | '));
    // and with the real data: nothing in X tools may be both link-less and without the stopgap
    const rd = await open(1280, 900, '#view=X%20tools');
    const bad = await rd.$$eval('article.item', (a) => a.filter((c) => !c.querySelector('.act a')).map((c) => c.querySelector('.nm').textContent));
    check('XSRC', 'real data: every X tools card has either a source link or the search fallback', bad.length === 0, bad.join(' | '));
  }

  // ---- R10: data line untouched + no console errors in any view
  try {
    const head = execSync('git show HEAD:index.html', { cwd: __dirname, maxBuffer: 1 << 26 }).toString();
    check('R10', 'DATA line identical to git HEAD', dataLine(head) === dataLine(fs.readFileSync(FILE, 'utf8')));
  } catch (e) {
    check('R10', 'DATA line identical to git HEAD', false, String(e));
  }
  const d = await open(1280, 900);
  const views = ['Ask', 'Gems', 'Overview', 'All', 'Top pick', 'GitHub', 'Skills', 'X tools', 'Conferences', 'News', 'Briefings'];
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
  const catBadges = await d.$$eval('.item .cat-tag', (e) => e.length);
  check('R4', 'category tag hidden inside a category tab', catBadges === 0, 'count=' + catBadges);

  // ---- R5: overview shows each item once
  await d.evaluate(() => (location.hash = 'view=Overview'));
  const ov = await names(d);
  check('R5', 'each item appears once on Overview', ov.length > 0 && new Set(ov).size === ov.length, `${ov.length} cards, ${new Set(ov).size} unique`);
  const panelTitles = await d.$$eval('.panel .sec', (e) => e.map((x) => x.textContent));
  check('R5', 'Overview has a New today panel and a Deadlines panel', panelTitles.some((t) => /New today/i.test(t)) && panelTitles.some((t) => /Deadline/i.test(t)), panelTitles.join('|'));

  // ---- R6: briefings
  await d.evaluate(() => (location.hash = 'view=Briefings'));
  const nBrief = JSON.parse(dataLine(fs.readFileSync(FILE, 'utf8')).slice(13).replace(/;\s*$/, '')).briefings.length;
  const br = await d.evaluate(() => ({
    links: document.querySelectorAll('.brief a[href^="https://"]').length,
    open: document.querySelector('details.brief')?.open,
    hint: /tap to expand/i.test(document.body.textContent),
    n: document.querySelectorAll('details.brief').length,
  }));
  check('R6', 'briefing URLs are clickable anchors', br.links > 5, JSON.stringify(br));
  check('R6', 'latest briefing open, every briefing listed, no "tap to expand" text', br.open === true && br.n === nBrief && !br.hint, JSON.stringify(br));

  // ---- R8: accessibility basics
  await d.evaluate(() => (location.hash = 'view=All'));
  const a11y = await d.evaluate(() => { const meta = document.querySelector('.item .meta'); return { metaPx: meta ? parseFloat(getComputedStyle(meta).fontSize) : 0 }; });
  const low = [];
  for (const v of ['', '#view=Overview', '#ask=Which%20deadlines%20close%20soon%3F', '#view=All', '#view=Conferences', '#view=Briefings']) {
    await d.evaluate((v) => (location.hash = v), v);
    await d.evaluate(() => document.querySelectorAll('details.brief').forEach((x) => (x.open = true)));
    low.push(...(await d.evaluate((s) => window.__low(s), SAMPLE)));
  }
  await d.evaluate(() => (location.hash = 'view=All'));
  a11y.low = [...new Set(low)];
  check('R8', 'text contrast >= 4.5:1 across views (dark theme, glass composited)', a11y.low.length === 0, a11y.low.join(', '));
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
  await a.focus('#tabs [data-view="All"]');
  await a.keyboard.press('Enter');
  const kf = await a.evaluate(() => document.activeElement.closest('#tabs') ? 'tabs' : document.activeElement.tagName);
  check('R8', 'keyboard focus stays on the tab bar after activating a tab', kf === 'tabs', 'focus=' + kf);
  const hv = ['', '#ask=Anything%20about%20agents%3F', '#view=Overview', '#view=All', '#view=GitHub', '#view=Conferences', '#view=Briefings'];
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
  const ph = await a.evaluate(() => window.__ratio(document.getElementById('search'), '::placeholder'));
  check('R8', 'search placeholder contrast >= 4.5:1', ph >= 4.5, ph.toFixed(2));
  const noise = await a.$$eval('.meta', (m) => m.filter((x) => /Seen 1/.test(x.textContent)).length);
  check('R3', 'single-sighting items do not say "Seen 1×"', noise === 0, 'count=' + noise);
  await a.evaluate(() => (location.hash = 'view=Overview'));
  const ag = await a.evaluate(() => ({ rows: document.querySelectorAll('.agenda .item time[datetime]').length, gap: Math.round(document.querySelector('.kpis').getBoundingClientRect().top - document.getElementById('chips').getBoundingClientRect().bottom) }));
  check('R5', 'Overview shows a dated agenda of deadlines', ag.rows >= 3, JSON.stringify(ag));
  check('R9', 'no dead gap between filters and Overview content (<= 24px)', ag.gap <= 24, 'gap=' + ag.gap);
  await a.context().close();

  // ---- Hub design system: theme, shell, palette, drawer
  const h = await open(1280, 900);
  check('HUB', 'dark is the default when the OS prefers dark', (await h.evaluate(() => document.documentElement.dataset.theme)) === 'dark');
  await h.click('#theme');
  const lightNow = await h.evaluate(() => document.documentElement.dataset.theme);
  await h.reload();
  const lightKept = await h.evaluate(() => [document.documentElement.dataset.theme, localStorage.getItem('theme')]);
  check('HUB', 'theme toggle flips and persists under the existing "theme" key', lightNow === 'light' && lightKept[0] === 'light' && lightKept[1] === 'light', JSON.stringify([lightNow, lightKept]));
  const lowLight = [];
  for (const v of ['', '#view=Overview', '#ask=Which%20deadlines%20close%20soon%3F', '#view=All', '#view=Conferences', '#view=Briefings']) {
    await h.evaluate((v) => (location.hash = v), v);
    await h.evaluate(() => document.querySelectorAll('details.brief').forEach((x) => (x.open = true)));
    lowLight.push(...(await h.evaluate((s) => window.__low(s), SAMPLE)));
  }
  check('R8', 'text contrast >= 4.5:1 across views (light theme)', lowLight.length === 0, [...new Set(lowLight)].join(', '));
  await h.click('#theme');

  await h.evaluate(() => (location.hash = 'view=GitHub'));
  check('HUB', 'items flagged "unverified" in the data get an Unverified badge', (await h.$$eval('.badge.unv', (e) => e.length)) >= 1);
  const rail = await h.$$eval('.item', (els) => els.every((e) => getComputedStyle(e, '::before').width === '3px'));
  check('HUB', 'every item has a 3px category rail', rail);

  await h.evaluate(() => (location.hash = 'view=Overview'));
  const w1 = await h.$eval('#sidebar', (s) => s.getBoundingClientRect().width);
  await h.click('#collapse');
  await h.waitForTimeout(300);
  const w2 = await h.$eval('#sidebar', (s) => s.getBoundingClientRect().width);
  await h.reload({ waitUntil: 'domcontentloaded' });
  await h.waitForSelector('#tabs .nav-item');
  const kept = await h.evaluate(() => document.documentElement.dataset.sidebar);
  const navNamed = await h.$$eval('.nav-item', (b) => b.map((x) => (x.textContent || '').trim()).filter(Boolean).length);
  check('HUB', 'sidebar collapses 248px -> 68px and persists', Math.round(w1) === 248 && Math.round(w2) === 68 && kept === 'collapsed', JSON.stringify([w1, w2, kept]));
  check('HUB', 'collapsed rail keeps accessible names for every nav item', navNamed === 10, 'named=' + navNamed);
  await h.click('#collapse');

  // palette
  await h.focus('#palbtn');
  await h.keyboard.press('Control+k');
  check('HUB', 'Ctrl+K opens the command palette', await h.$eval('#palette', (d) => d.open));
  await h.keyboard.type('conf');
  await h.keyboard.press('Enter');
  const afterView = await h.evaluate(() => ({ open: document.getElementById('palette').open, hash: location.hash, focus: document.activeElement.id }));
  check('HUB', 'palette jumps to a section and closes', !afterView.open && /view=Conferences/.test(afterView.hash) && afterView.focus === 'viewtitle', JSON.stringify(afterView));
  await h.keyboard.press('Control+k');
  await h.keyboard.type('agent');
  const opts = await h.$$eval('#pal-list [role=option]', (o) => o.length);
  await h.keyboard.press('ArrowDown');
  const picked1 = await h.$eval('#pal-list [aria-selected="true"] span', (e) => e.textContent);
  await h.keyboard.press('Enter');
  const afterItem = await h.evaluate(() => ({ hash: decodeURIComponent(location.hash).replace(/\+/g, ' '), cards: [...document.querySelectorAll('.item .nm')].map((n) => n.textContent) }));
  check('HUB', 'palette finds items and filters to the chosen one', opts >= 2 && afterItem.hash.includes('q=' + picked1) && afterItem.cards.includes(picked1), JSON.stringify([opts, picked1, afterItem]));
  await h.focus('#palbtn');
  await h.keyboard.press('Control+k');
  await h.keyboard.press('Escape');
  const palBack = await h.evaluate(() => ({ open: document.getElementById('palette').open, focus: document.activeElement.id }));
  check('HUB', 'Escape closes the palette and returns focus to the opener', !palBack.open && palBack.focus === 'palbtn', JSON.stringify(palBack));
  await h.goto(URL);
  await h.keyboard.press('Tab');
  await h.keyboard.press('Enter');
  check('HUB', 'skip link moves focus to the main content', (await h.evaluate(() => document.activeElement.id)) === 'main');
  await h.context().close();

  // rail at tablet width
  const t2 = await open(800, 900);
  const tw = await t2.$eval('#sidebar', (s) => Math.round(s.getBoundingClientRect().width));
  check('HUB', 'sidebar becomes an icon rail at tablet width', tw === 68, 'width=' + tw);
  await t2.context().close();

  // phone drawer
  const ph2 = await open(390, 844);
  check('HUB', 'phone: navigation drawer is closed (and unreachable) by default', !(await ph2.isVisible('#sidebar')));
  await ph2.click('#menu');
  await ph2.waitForTimeout(300);
  check('HUB', 'phone: menu button opens the drawer', await ph2.isVisible('#sidebar'));
  await ph2.keyboard.press('Escape');
  await ph2.waitForTimeout(300);
  const closed = await ph2.evaluate(() => ({ focus: document.activeElement.id, exp: document.getElementById('menu').getAttribute('aria-expanded') }));
  check('HUB', 'phone: Escape closes the drawer and returns focus to the menu button', closed.focus === 'menu' && closed.exp === 'false', JSON.stringify(closed));
  await ph2.click('#menu');
  await ph2.waitForTimeout(300);
  await ph2.click('#sidebar [data-view="GitHub"]');
  await ph2.waitForTimeout(300);
  const picked = await ph2.evaluate(() => ({ hash: location.hash, shown: !!document.getElementById('sidebar').offsetParent && getComputedStyle(document.getElementById('sidebar')).visibility !== 'hidden' }));
  check('HUB', 'phone: choosing a section closes the drawer and navigates', /GitHub/.test(picked.hash) && !picked.shown, JSON.stringify(picked));
  await ph2.context().close();

  // ---- ASK: chat-style home, answers with numbered sources, follow-ups, recent questions
  {
    const k = await open(1280, 900);
    const home = await k.evaluate(() => ({ comp: !!document.querySelector('#ask-home-in'), sugg: document.querySelectorAll('.sugg').length, disc: document.querySelectorAll('.disc').length, mark: !!document.querySelector('.hero-mark'), cur: document.getElementById('newchat').hasAttribute('aria-current'), title: document.getElementById('viewtitle').textContent }));
    check('ASK', 'home opens on the composer with suggestions, discover cards and the Lode mark', home.comp && home.sugg >= 4 && home.disc >= 3 && home.mark && home.cur, JSON.stringify(home));
    check('ASK', 'send is disabled while the composer is empty', await k.$eval('#ask-home .send', (b) => b.disabled));
    await k.fill('#ask-home-in', 'Which deadlines close soon?');
    await k.press('#ask-home-in', 'Enter');
    await k.waitForSelector('.turn .answer', { timeout: 4000 });
    const a1 = await k.evaluate(() => ({ hash: decodeURIComponent(location.hash), first: document.querySelector('.src .t')?.textContent || '', cites: document.querySelectorAll('.answer .cite').length, rel: document.querySelectorAll('.rel').length, focus: document.activeElement.id, dock: !document.getElementById('dock').hidden }));
    check('ASK', 'Enter asks: hash holds the question and the answer cites numbered sources', /ask=Which deadlines close soon\?/.test(a1.hash.replace(/\+/g, ' ')) && a1.cites >= 3, JSON.stringify(a1));
    check('ASK', 'deadline answer leads with the nearest open deadline', /Advances/.test(a1.first), a1.first);
    check('ASK', 'answer offers related follow-ups and a docked follow-up composer; focus moves to the question', a1.rel >= 3 && a1.dock && a1.focus === 'turn-0', JSON.stringify(a1));
    await k.click('.answer .cite[data-src="0-1"]');
    const cf = await k.evaluate(() => document.activeElement.closest('.srcwrap')?.id || document.activeElement.tagName);
    check('ASK', 'a citation jumps to its source card', cf === 'src-0-1', cf);
    await k.fill('#ask-dock-in', 'Anything about agents?');
    await k.press('#ask-dock-in', 'Enter');
    await k.waitForFunction(() => document.querySelectorAll('.turn .answer').length === 2, null, { timeout: 4000 });
    const a2 = await k.evaluate(() => ({ asks: new URLSearchParams(location.hash.slice(1)).getAll('ask'), srcs: [...document.querySelectorAll('#turn-1 ~ .srcwrap .item')].length, hits: [...document.querySelectorAll('.turn:last-child .srcwrap')].slice(0, 3).map((w) => /agent/i.test(w.textContent)) }));
    check('ASK', 'follow-up appends a second turn and both questions stay in the URL', a2.asks.length === 2 && a2.hits.length > 0 && a2.hits.every(Boolean), JSON.stringify(a2));
    await k.reload();
    await k.waitForSelector('.turn .answer');
    const kept = await k.evaluate(() => ({ turns: document.querySelectorAll('.turn').length, recent: [...document.querySelectorAll('.recent-item')].map((r) => r.textContent) }));
    check('ASK', 'reload restores the thread; the first question is listed under Recent questions', kept.turns === 2 && kept.recent[0] === 'Which deadlines close soon?', JSON.stringify(kept));
    await k.click('#newchat');
    const back = await k.evaluate(() => ({ hash: location.hash, focus: document.activeElement.id }));
    check('ASK', 'New question returns to an empty home with the composer focused', back.hash === '' && back.focus === 'ask-home-in', JSON.stringify(back));
    await k.fill('#ask-home-in', 'zzqx flarbnog');
    await k.press('#ask-home-in', 'Enter');
    await k.waitForSelector('.noans', { timeout: 4000 });
    check('ASK', 'a question with no matches shows the empty state and suggestions', (await k.$$eval('.rel', (r) => r.length)) >= 3);
    await k.evaluate(() => (location.hash = 'view=GitHub'));
    const repo = await k.$eval('.item .nm', (e) => e.textContent);
    await k.click('#newchat');
    await k.fill('#ask-home-in', 'Tell me about ' + repo);
    await k.press('#ask-home-in', 'Enter');
    await k.waitForSelector('.turn .answer', { timeout: 4000 });
    const det = await k.evaluate(() => ({ first: document.querySelector('.src .t').textContent, p: document.querySelector('.answer p').textContent }));
    check('ASK', '"Tell me about X" answers about that exact item first', det.first === repo && det.p.startsWith(repo) && /tagged/.test(det.p), JSON.stringify(det));
    check('ASK', 'no page errors while asking', k.errors.length === 0, k.errors.join(' | '));
    await k.context().close();
    const pm = await open(390, 844);
    const pov = await pm.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    check('ASK', 'phone: Ask home has no horizontal overflow', !pov);
    await pm.context().close();
  }

  // ---- GEMS: gems.json from the gem finder, served over http (browsers block fetch on file://)
  {
    const http = require('http');
    const fx = { updated: '2026-12-10', gems: [
      { name: 'acme/tiny-crm-agent', link: 'https://github.com/acme/tiny-crm-agent', found: '2026-12-10', tag: 'Try (15 minutes)', area: 'Sales', stars: 182, stars_per_week: 41, language: 'TypeScript', license: 'MIT', score: 88, what: 'An agent that keeps a small CRM tidy.', why: 'Small and rising fast.', how: 'Point it at a test pipeline.' },
      { name: 'acme/invoice-lens', link: 'https://github.com/acme/invoice-lens', found: '2026-12-09', tag: 'Watch', area: 'Finance', stars: 96, stars_per_week: 12, language: 'Python', license: 'Apache-2.0', score: 71, what: 'Reads invoices into rows.', why: 'Finance teams retype these.', how: 'Try five real invoices.' },
    ] };
    const srv = http.createServer((req, res) => {
      const u = decodeURIComponent(req.url.split('?')[0]);
      if (u === '/gems.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(fx)); }
      const f = path.join(__dirname, u === '/' ? 'index.html' : u);
      if (!f.startsWith(__dirname) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + srv.address().port + '/';
    const g = await open(1280, 900);
    await g.goto(base + '#view=Gems');
    await g.waitForSelector('.item .badge.gem', { timeout: 4000 });
    const gv = await g.evaluate(() => ({ n: document.querySelector('#tabs [data-view="Gems"] .nav-count')?.textContent, cards: [...document.querySelectorAll('.item')].map((c) => ({ nm: c.querySelector('.nm').textContent, stats: c.querySelector('.gem-stats')?.textContent || '' })) }));
    check('GEMS', 'Gems view lists gems newest first with a nav count', gv.n === '2' && gv.cards.length === 2 && gv.cards[0].nm === 'acme/tiny-crm-agent', JSON.stringify(gv));
    check('GEMS', 'gem cards show stars, weekly growth and language', /182\s*stars/.test(gv.cards[0].stats) && /\+41\s*a week/.test(gv.cards[0].stats) && /TypeScript/.test(gv.cards[0].stats), gv.cards[0].stats);
    await g.goto(base + '#ask=Show%20me%20hidden%20GitHub%20gems');
    await g.waitForFunction(() => /tiny-crm-agent/.test(document.querySelector('.src .t')?.textContent || ''), null, { timeout: 4000 }).catch(() => {});
    const ga = await g.evaluate(() => [...document.querySelectorAll('.src .t')].map((t) => t.textContent));
    check('GEMS', 'asking for gems answers from the gems', ga.length === 2 && ga[0] === 'acme/tiny-crm-agent', JSON.stringify(ga));
    check('GEMS', 'no page errors over http', g.errors.length === 0, g.errors.join(' | '));
    await g.context().close();
    srv.close();
    const ge = await open(1280, 900, '#view=Gems');
    const empty = await ge.evaluate(() => ({ art: !!document.querySelector('.empty-art svg'), txt: document.querySelector('.empty-art')?.textContent || '' }));
    check('GEMS', 'without gems.json the Gems view shows an illustrated empty state', empty.art && /No gems yet/.test(empty.txt), JSON.stringify(empty));
    await ge.context().close();
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
