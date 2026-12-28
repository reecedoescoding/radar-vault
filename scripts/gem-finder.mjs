#!/usr/bin/env node
// Lode gem finder: digs GitHub for small, fast-rising repos with real business use,
// scores them, has an LLM (via OpenRouter) judge and write them up, and adds the best
// few to gems.json. index.html loads gems.json into the Gems section.
//
// Run:  node scripts/gem-finder.mjs [--dry-run]
// Env:  GITHUB_TOKEN        required in CI (the Action's built-in token is enough)
//       OPENROUTER_API_KEY  optional; without it, write-ups come from a plain template
//       GEM_MODEL           OpenRouter model id (default below)
//       GEM_FALLBACK_MODEL  model to retry with if GEM_MODEL fails (default below)
//       GEMS_PER_DAY        how many gems to add per run (default 5)
//       GEM_CONTEXT         optional one line about who the gems are for, e.g. "a sports media company"
//       GEM_USE_GH_CLI=1    use the `gh` CLI for GitHub calls instead of GITHUB_TOKEN (local runs)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'gems.json');
const DRY = process.argv.includes('--dry-run');
const NOW = Date.now();
const DAY = 864e5;
const TODAY = new Date(NOW).toISOString().slice(0, 10);
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const PER_DAY = Math.max(1, Math.min(15, Number(process.env.GEMS_PER_DAY) || 5));
const KEEP = 300;
const MODEL = process.env.GEM_MODEL || 'deepseek/deepseek-v4.1-flash-1214';
const FALLBACK_MODEL = process.env.GEM_FALLBACK_MODEL || 'anthropic/claude-sonnet-4.5';
const CONTEXT = (process.env.GEM_CONTEXT || '').slice(0, 300);
const log = (...a) => console.log('[gems]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- where to dig: business areas and the GitHub searches that cover them
const AREAS = [
  ['Agents', ['topic:ai-agents', 'topic:agents topic:llm', 'topic:mcp-server', 'topic:mcp']],
  ['Automation', ['topic:automation topic:llm', 'topic:workflow-automation', 'topic:browser-automation', 'topic:rpa']],
  ['Sales', ['topic:crm', 'topic:sales topic:ai', 'topic:lead-generation']],
  ['Support', ['topic:customer-support', 'topic:helpdesk', 'topic:chatbot topic:business']],
  ['Finance', ['topic:invoice', 'topic:accounting', 'topic:finance topic:llm']],
  ['Docs', ['topic:document-processing', 'topic:pdf topic:llm', 'topic:rag', 'topic:ocr topic:llm']],
  ['Marketing', ['topic:marketing topic:ai', 'topic:seo topic:ai', 'topic:social-media topic:automation']],
  ['Data', ['topic:text-to-sql', 'topic:analytics topic:llm', 'topic:business-intelligence']],
  ['Dev', ['topic:developer-tools topic:llm', 'topic:code-review topic:ai', 'topic:testing topic:llm']],
];
const BIZ = /\b(business|team|company|customer|client|crm|sales|lead|invoice|account|finance|support|ticket|helpdesk|workflow|automat|report|dashboard|analytic|document|pdf|contract|email|meeting|schedul|marketing|seo|content|compliance|ops|operations|internal|enterprise|self-host|no-code|integration|slack|notion|sheets|excel)/gi;
// never recommend: offensive security, cheats, NSFW
const AVOID = /\b(pentest\w*|exploits?|red.?team|jailbreak\w*|crack(ed|er)?|bypass\w*|cheats?|uncensored|nsfw|botnet|keylogger|stealer|spam\w*|scalp\w*|keygen|activat(or|ion key)|serial key|license key|full.?version|free.?download|premium.?unlock|mod.?apk|pirat\w*|torrent)\b/i;
// gems are written up in English, so the repo should describe itself in English
const english = (t) => { const non = (t.match(/[^\x00-\x7F]/g) || []).length / t.length; const hits = new Set((t.toLowerCase().match(/\b(the|and|for|with|your|to|of|in|on|from|that|a|an|is)\b/g) || [])).size; return non < .08 && hits >= 2; };
const JUNK = /(awesome|tutorial|course|homework|interview|roadmap|cheat.?sheet|curriculum|leetcode|dotfiles|book|lecture|bootcamp|learning-path|\bexamples?\b|starter|boilerplate|my-|-demo\b|clone)/i;

// ---- GitHub
async function gh(p, raw) {
  if (process.env.GEM_USE_GH_CLI) {
    const args = ['api', '-X', 'GET', p];
    if (raw) args.push('-H', 'Accept: application/vnd.github.raw');
    const out = execFileSync('gh', args, { maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    return raw ? out : JSON.parse(out);
  }
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is not set (or set GEM_USE_GH_CLI=1)');
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch('https://api.github.com/' + p, { headers: { Authorization: 'Bearer ' + token, Accept: raw ? 'application/vnd.github.raw' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'lode-gem-finder' } });
    if (r.status === 403 || r.status === 429) { const wait = Math.min(65, Number(r.headers.get('retry-after')) || 20 * (attempt + 1)); log('rate limited, waiting', wait + 's'); await sleep(wait * 1000); continue; }
    if (!r.ok) throw new Error(`GitHub ${r.status} for ${p}`);
    return raw ? r.text() : r.json();
  }
  throw new Error('GitHub rate limit did not clear for ' + p);
}

// ---- what is already known: radar entries in index.html + earlier gems
function known() {
  const names = new Set();
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const line = html.split('\n').find((l) => l.startsWith('const DATA = '));
  if (line) {
    const data = JSON.parse(line.slice('const DATA = '.length).replace(/;\s*$/, ''));
    for (const e of data.entries) {
      if (/^[\w.-]+\/[\w.-]+$/.test(e.name)) names.add(e.name.toLowerCase());
      const m = /github\.com\/([\w.-]+\/[\w.-]+)/i.exec(e.link || '');
      if (m) names.add(m[1].toLowerCase().replace(/\.git$/, ''));
    }
  }
  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { gems: [] };
  for (const g of prev.gems || []) names.add(g.name.toLowerCase());
  return { names, prev };
}

// ---- score: fast-rising but still small, active, licensed, clearly for business work
function score(r) {
  const ageWeeks = Math.max(1, (NOW - Date.parse(r.created_at)) / (7 * DAY));
  const perWeek = r.stargazers_count / ageWeeks;
  const pushedDays = (NOW - Date.parse(r.pushed_at)) / DAY;
  const text = [r.name, r.description, ...(r.topics || [])].join(' ');
  const biz = new Set((text.match(BIZ) || []).map((w) => w.toLowerCase())).size;
  const s = r.stargazers_count;
  const parts = {
    velocity: Math.min(1, Math.log10(1 + perWeek) / 2), // ~100 stars/week -> 1
    business: Math.min(1, biz / 3),
    fresh: pushedDays <= 7 ? 1 : pushedDays <= 30 ? .6 : .2,
    size: s >= 50 && s <= 600 ? 1 : s < 50 ? .55 : .7, // the sweet spot for "not found yet"
    license: r.license && r.license.spdx_id && r.license.spdx_id !== 'NOASSERTION' ? 1 : .4,
  };
  const total = 100 * (.4 * parts.velocity + .2 * parts.business + .15 * parts.fresh + .15 * parts.size + .1 * parts.license);
  return { total: Math.round(total), perWeek };
}

async function search(knownNames) {
  const pushed = iso(NOW - 30 * DAY), created = iso(NOW - 540 * DAY);
  const found = new Map();
  for (const [area, queries] of AREAS) {
    for (const q of queries) {
      const query = `${q} stars:20..1500 pushed:>${pushed} created:>${created} fork:false archived:false`;
      try {
        const res = await gh(`search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=40`);
        for (const r of res.items || []) {
          const name = r.full_name;
          if (found.has(name) || knownNames.has(name.toLowerCase())) continue;
          if (!r.description || r.description.length < 20 || JUNK.test(name) || JUNK.test(r.description)) continue;
          // under three weeks old with a burst of stars is the classic star-farmed or malware-lure pattern
          if (NOW - Date.parse(r.created_at) < 21 * DAY) continue;
          if (AVOID.test(name + ' ' + r.description + ' ' + (r.topics || []).join(' ')) || !english(r.description)) continue;
          found.set(name, { r, area });
        }
      } catch (e) { log('search failed:', q, e.message); }
      await sleep(process.env.GEM_USE_GH_CLI ? 2200 : 2100); // search API: 30 requests a minute
    }
  }
  return [...found.values()].map(({ r, area }) => ({ r, area, ...score(r) })).sort((a, b) => b.total - a.total);
}

async function enrich(c) {
  try { c.readme = String(await gh(`repos/${c.r.full_name}/readme`, true)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 2500); } catch { c.readme = ''; }
  try { c.contributors = (await gh(`repos/${c.r.full_name}/contributors?per_page=5&anon=0`)).length; } catch { c.contributors = null; }
  if (c.contributors != null && c.contributors < 2) c.total -= 6; // one-person weekend projects rank lower
  if (c.readme && c.readme.length < 300) c.total -= 8; // no real README, no real product
}

// ---- LLM judge + writer (OpenRouter). Returns a map name -> verdict, or null on any failure.
async function judgeWith(cands, MODEL) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) { log('no OPENROUTER_API_KEY: using template write-ups'); return null; }
  const repos = cands.map((c) => ({ name: c.r.full_name, area_guess: c.area, stars: c.r.stargazers_count, stars_per_week: Math.round(c.perWeek), language: c.r.language, topics: c.r.topics, description: c.r.description, readme_excerpt: c.readme }));
  const prompt = `You pick "gems" for a daily AI briefing: small GitHub repos (few stars) that could make a real difference to how a business team works. ${CONTEXT ? 'The reader works at ' + CONTEXT + '. ' : ''}Judge each repo below on its README and metadata.

For each repo return:
- "name": as given
- "impact": 1-10, how much this could change day-to-day business work if it does what it says (10 = would change how a team works; 1 = toy, demo, or developer-only curiosity)
- "tag": "Try" if a team could test it in about 15 minutes, otherwise "Watch"
- "area": one of Agents, Automation, Sales, Support, Finance, Docs, Marketing, Data, Dev
- "what": one plain sentence on what it does (no hype, no "revolutionary")
- "why": one sentence on why it matters for a business team
- "how": one concrete first test someone could run this week

Use British spelling. Be sceptical: thin READMEs, wrappers around one API call and abandoned-looking projects score low. Anything that looks like pirated or cracked commercial software, a download lure, star farming or offensive security tooling scores 1.
Reply with JSON only: {"repos":[...]}

Repos:
${JSON.stringify(repos)}`;
  // Reasoning models (e.g. DeepSeek's) think before answering, so leave room for that; some providers
  // refuse JSON mode, so retry once without it. Any <think> text is stripped before parsing.
  const call = (json) => fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'X-Title': 'Lode gem finder' },
    body: JSON.stringify(Object.assign({ model: MODEL, temperature: 0.2, max_tokens: 12000, messages: [{ role: 'user', content: prompt }] }, json ? { response_format: { type: 'json_object' } } : {})),
  });
  try {
    let r = await call(true);
    if (r.status === 400) { log('OpenRouter refused JSON mode for', MODEL, '- retrying without it'); r = await call(false); }
    if (!r.ok) { log('OpenRouter', r.status, (await r.text()).slice(0, 300)); return null; }
    const j = await r.json();
    const text = String(j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '');
    if (!text.includes('{')) { log('OpenRouter returned no JSON (finish_reason:', j.choices?.[0]?.finish_reason + ')'); return null; }
    const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    log(`judged ${(json.repos || []).length} repos with ${MODEL}`);
    return new Map((json.repos || []).map((v) => [String(v.name).toLowerCase(), v]));
  } catch (e) { log('OpenRouter failed:', e.message); return null; }
}

async function judge(cands) {
  if (!process.env.OPENROUTER_API_KEY) return judgeWith(cands, MODEL);
  for (const m of [...new Set([MODEL, FALLBACK_MODEL])]) {
    const v = await judgeWith(cands, m);
    if (v && v.size) { judge.model = m; return v; }
    log(`no usable verdicts from ${m}`);
  }
  return null;
}
judge.model = MODEL;

const sentence = (s) => { s = String(s || '').trim().replace(/\s+/g, ' '); return s && !/[.!?]$/.test(s) ? s + '.' : s; };
function template(c) {
  const s = c.r.stargazers_count, w = Math.round(c.perWeek);
  return {
    what: sentence(c.r.description),
    why: `Only ${s} stars but gaining about ${w} a week, so it is early: worth a look before it gets crowded.`,
    how: `Read the README, run the quick start and try it on one real ${c.area.toLowerCase()} task.`,
    tag: w >= 25 ? 'Try (15 minutes)' : 'Watch',
    area: c.area,
  };
}

async function main() {
  const { names, prev } = known();
  log(`known repos: ${names.size}; digging...`);
  const cands = await search(names);
  log(`candidates: ${cands.length}`);
  if (!cands.length) return log('nothing new found');
  const shortlist = cands.slice(0, Math.max(12, PER_DAY * 3));
  for (const c of shortlist) await enrich(c);
  const verdicts = await judge(shortlist);
  for (const c of shortlist) {
    const v = verdicts && verdicts.get(c.r.full_name.toLowerCase());
    c.verdict = v;
    c.final = v ? .5 * c.total + .5 * 10 * Math.max(1, Math.min(10, Number(v.impact) || 1)) : c.total;
  }
  const picks = shortlist.filter((c) => !c.verdict || Number(c.verdict.impact) >= 5).sort((a, b) => b.final - a.final).slice(0, PER_DAY);
  const gems = picks.map((c) => {
    const v = c.verdict, t = template(c);
    return {
      name: c.r.full_name, link: c.r.html_url, found: TODAY,
      tag: v ? (v.tag === 'Try' ? 'Try (15 minutes)' : 'Watch') : t.tag,
      area: v && v.area ? String(v.area) : t.area,
      what: v ? sentence(v.what) : t.what, why: v ? sentence(v.why) : t.why, how: v ? sentence(v.how) : t.how,
      stars: c.r.stargazers_count, stars_per_week: Math.round(c.perWeek * 10) / 10, language: c.r.language || '',
      license: c.r.license && c.r.license.spdx_id !== 'NOASSERTION' ? c.r.license.spdx_id : '',
      topics: (c.r.topics || []).slice(0, 6), created: c.r.created_at.slice(0, 10), pushed: c.r.pushed_at.slice(0, 10),
      score: Math.round(c.final), impact: v ? Number(v.impact) : null, writer: v ? 'openrouter:' + judge.model : 'template',
    };
  });
  for (const g of gems) log(`${g.score}  ${g.name}  ★${g.stars} +${g.stars_per_week}/wk  ${g.area}  ${g.tag}`);
  if (DRY) return log('dry run: gems.json not written');
  const out = { updated: TODAY, gems: [...gems, ...(prev.gems || [])].slice(0, KEEP) };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
  log(`wrote ${gems.length} new gems (${out.gems.length} total) to gems.json`);
}

main().catch((e) => { console.error('[gems] failed:', e); process.exit(1); });
