// MonthWise — daily reminders + Monday summary (Supabase Edge Function)
//
// Weekdays: each person gets one email listing their tasks due today/tomorrow, overdue tasks,
// tasks sent back to them, and reviews waiting on them (nothing to report → no email).
// Mondays: owners and admins also get a summary of the current close per department.
//
// Triggered every morning by pg_cron (see supabase/migrations/005_reminders.sql). Safe to call
// repeatedly: email_log makes sure each person gets at most one email of each kind per day.
//   POST {}                         → run for everyone (what the cron does)
//   POST {"test":true} + user JWT   → send the caller their own email(s) right now
//   GET  ?unsub=<member>&k=<kind>&t=<sig> → one-click unsubscribe link from the emails
//
// Secrets: RESEND_API_KEY (Resend → API Keys, "Sending access"). Optional: APP_URL, REMINDER_FROM.
// Deploy:  supabase functions deploy daily-reminders --no-verify-jwt
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const RESEND_KEY = Deno.env.get('RESEND_API_KEY') || '';
const APP_URL = (Deno.env.get('APP_URL') || 'https://monthwise.org/').replace(/\/?$/, '/');
const FROM = Deno.env.get('REMINDER_FROM') || 'MonthWise <reminders@monthwise.org>';
const REPLY_TO = 'support@monthwise.org';
const db = createClient(SUPABASE_URL, SERVICE_KEY);

// ── Dates (mirrors the app: weekends/holidays push a deadline to the next working day) ──
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const dim = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const naiveDay = (raw: number, y: number, m: number) => raw === 0 ? dim(y, m) : Math.min(raw, dim(y, m));
function effDate(base: number, adj: number | null, y: number, m: number, hol: Record<string, { day: number }[]>, skipW: boolean, mode = 'day') {
  if (mode === 'wd' && adj == null) {          // Nth working day of the month (0 = last one)
    const hols = (hol[`${y}-${m}`] || []).map(h => h.day), w: number[] = [];
    for (let d = 1; d <= dim(y, m); d++) { const dow = new Date(Date.UTC(y, m, d)).getUTCDay(); if (dow !== 0 && dow !== 6 && !hols.includes(d)) w.push(d); }
    if (!w.length) return new Date(Date.UTC(y, m, dim(y, m)));
    return new Date(Date.UTC(y, m, base === 0 ? w[w.length - 1] : w[Math.min(base, w.length) - 1]));
  }
  let d = new Date(Date.UTC(y, m, naiveDay(adj ?? base, y, m)));
  for (let g = 0; g < 60; g++) {
    const k = `${d.getUTCFullYear()}-${d.getUTCMonth()}`, dow = d.getUTCDay();
    const isHol = (hol[k] || []).some(h => h.day === d.getUTCDate());
    if ((skipW && (dow === 0 || dow === 6)) || isHol) d = new Date(d.getTime() + 864e5); else break;
  }
  return d;
}
const shift = (y: number, m: number, n: number) => { const i = y * 12 + m + n; return { y: Math.floor(i / 12), m: ((i % 12) + 12) % 12 }; };
const iso = (d: Date) => d.toISOString().slice(0, 10);
const fmt = (d: Date) => `${DOW[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}`;
const done = (v?: string | null) => v === 'DONE' || v === 'N/A';

// ── Unsubscribe links ──
async function sign(member: string, kind: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SERVICE_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${member}:${kind}`));
  return [...new Uint8Array(sig)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}
const unsubUrl = async (member: string, kind: string) =>
  `${SUPABASE_URL}/functions/v1/daily-reminders?unsub=${member}&k=${kind}&t=${await sign(member, kind)}`;

// ── Email ──
const esc = (s: string) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
function layout(title: string, intro: string, body: string, footer: string) {
  return `<!doctype html><html><body style="margin:0;background:#f4f6fa;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#101828">
  <div style="max-width:600px;margin:0 auto;padding:24px 16px">
    <div style="font-weight:800;font-size:18px;color:#0C2C5D;margin-bottom:16px">MonthWise</div>
    <div style="background:#fff;border:1px solid #e4e7ec;border-radius:14px;padding:24px">
      <h1 style="font-size:20px;margin:0 0 6px">${esc(title)}</h1>
      <p style="margin:0 0 18px;color:#475467;font-size:14px">${intro}</p>
      ${body}
      <a href="${APP_URL}" style="display:inline-block;margin-top:18px;background:#1170F3;color:#fff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:9px;font-size:14px">Open MonthWise</a>
    </div>
    <p style="font-size:12px;color:#98a2b3;margin:16px 4px;line-height:1.5">${footer}</p>
  </div></body></html>`;
}
type Item = { name: string; dept: string; due: Date; note?: string };
function section(title: string, color: string, items: Item[], dueLabel = 'Due') {
  if (!items.length) return '';
  const rows = items.map(i => `<tr><td style="padding:8px 0;border-top:1px solid #f2f4f7;font-size:14px"><b>${esc(i.name)}</b>
    <div style="color:#667085;font-size:12.5px">${esc(i.dept)}${i.note ? ` · ${esc(i.note)}` : ''}</div></td>
    <td style="padding:8px 0;border-top:1px solid #f2f4f7;font-size:13px;color:${color};white-space:nowrap;text-align:right;vertical-align:top">${dueLabel} ${fmt(i.due)}</td></tr>`).join('');
  return `<div style="margin:0 0 16px"><div style="font-size:12px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:${color};margin-bottom:4px">${esc(title)} · ${items.length}</div>
    <table style="width:100%;border-collapse:collapse">${rows}</table></div>`;
}
async function send(to: string, subject: string, html: string, unsub: string) {
  if (!RESEND_KEY) throw new Error('RESEND_API_KEY is not set');
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], reply_to: REPLY_TO, subject, html,
      headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
  await new Promise(res => setTimeout(res, 600));   // stay under Resend's rate limit
}

// ── Build everything one company needs to send today ──
function active(o: any, now: Date) {
  const s = o.subscription_status;
  return s === 'active' || s === 'past_due'
    || (s === 'trialing' && new Date(o.trial_ends_at) > now)
    || (s === 'canceled' && o.current_period_end && new Date(o.current_period_end) > now);
}
async function buildForOrg(org: any, today: Date) {
  const [deptsR, membersR, cfgR] = await Promise.all([
    db.from('departments').select('id,name').eq('org_id', org.id),
    db.from('members').select('id,user_id,name,email,role,reminders,digest').eq('org_id', org.id),
    db.from('org_config').select('key,value').eq('org_id', org.id),
  ]);
  const depts = new Map((deptsR.data || []).map((d: any) => [d.id, d.name]));
  const members = membersR.data || [];
  const cfg = Object.fromEntries((cfgR.data || []).map((r: any) => [r.key, r.value]));
  const hol = cfg.holidays || {};
  const skipW = org.skip_weekends !== false, next = org.deadline_mode === 'next';
  const ty = today.getUTCFullYear(), tm = today.getUTCMonth();
  const tomorrow = new Date(today.getTime() + 864e5), oldest = new Date(today.getTime() - 60 * 864e5);
  const created = new Date(org.created_at); const createdIdx = created.getUTCFullYear() * 12 + created.getUTCMonth();
  // The months whose deadlines can be overdue, due now or due soon.
  const months = [-2, -1, 0].map(n => shift(ty, tm, n));
  const mt = await db.from('month_tasks').select('*').eq('org_id', org.id).in('year', [...new Set(months.map(x => x.y))]);
  const st = await db.from('task_statuses').select('*').eq('org_id', org.id).in('year', [...new Set(months.map(x => x.y))]);
  const status = new Map((st.data || []).map((r: any) => [`${r.year}-${r.month}-${r.task_id}`, r]));

  const per = new Map<string, { today: Item[]; soon: Item[]; overdue: Item[]; back: Item[]; review: Item[] }>();
  const bucket = (id: string) => { if (!per.has(id)) per.set(id, { today: [], soon: [], overdue: [], back: [], review: [] }); return per.get(id)!; };
  const closeIdx = next ? shift(ty, tm, -1) : { y: ty, m: tm };      // the close in progress, for the digest
  const digest = new Map<string, { name: string; total: number; done: number; overdue: number; review: number; back: number; behind: Map<string, number> }>();

  for (const { y, m } of months) {
    if (y * 12 + m < createdIdx) continue;
    const dueM = next ? shift(y, m, 1) : { y, m };
    for (const [deptId, deptName] of depts) {
      let tasks = (mt.data || []).filter((t: any) => t.dept_id === deptId && t.year === y && t.month === m)
        .map((t: any) => ({ id: t.task_id, name: t.name, ownerId: t.owner_id, reviewerId: t.reviewer_id, deadlineDay: t.deadline_day, dueMode: t.due_mode, months: t.months }));
      if (!tasks.length) tasks = (cfg['template:' + deptId] || []).map((t: any) => ({ ...t, id: String(t.id) }));
      for (const t of tasks) {
        if (t.months && t.months.length && !t.months.includes(m)) continue;   // quarterly / yearly task, not this month
        const s: any = status.get(`${y}-${m}-${t.id}`) || {};
        const due = effDate(t.deadlineDay ?? 0, s.adjusted_deadline ?? null, dueM.y, dueM.m, hol, skipW, t.dueMode);
        const ownerDone = done(s.owner_status), allDone = ownerDone && (!t.reviewerId || done(s.reviewer_status));
        const item: Item = { name: t.name, dept: deptName, due };
        if (y === closeIdx.y && m === closeIdx.m) {
          const g = digest.get(deptId) || { name: deptName, total: 0, done: 0, overdue: 0, review: 0, back: 0, behind: new Map() };
          g.total++; if (allDone) g.done++;
          else if (s.reviewer_status === 'SENT_BACK') g.back++;
          else if (ownerDone) g.review++;
          if (!allDone && due < today) { g.overdue++; if (t.ownerId && !ownerDone) g.behind.set(t.ownerId, (g.behind.get(t.ownerId) || 0) + 1); }
          digest.set(deptId, g);
        }
        if (allDone) continue;
        if (!ownerDone && t.ownerId) {
          const b = bucket(t.ownerId);
          if (s.reviewer_status === 'SENT_BACK') b.back.push({ ...item, note: s.review_note ? `“${s.review_note}”` : 'sent back' });
          else if (iso(due) === iso(today)) b.today.push(item);
          else if (iso(due) === iso(tomorrow)) b.soon.push(item);
          else if (due < today && due >= oldest) b.overdue.push(item);
        } else if (ownerDone && t.reviewerId && !s.reviewer_status) {
          const owner = members.find((x: any) => x.id === t.ownerId);
          bucket(t.reviewerId).review.push({ ...item, note: owner ? `done by ${owner.name}` : undefined });
        }
      }
    }
  }
  return { members, per, digest, closeIdx };
}

async function runOrg(org: any, today: Date, opts: { onlyUser?: string; force?: boolean }) {
  const { members, per, digest, closeIdx } = await buildForOrg(org, today);
  const isMonday = today.getUTCDay() === 1, weekday = today.getUTCDay() >= 1 && today.getUTCDay() <= 5;
  const out: string[] = [];
  for (const m of members) {
    if (!m.email || !m.user_id) continue;                                  // no login → no email
    if (opts.onlyUser && m.user_id !== opts.onlyUser) continue;
    const b = per.get(m.id);
    const count = b ? b.today.length + b.soon.length + b.overdue.length + b.back.length + b.review.length : 0;
    // Test email with nothing due: still send one, so the setup can be checked.
    if (opts.force && !count) {
      const unsub = await unsubUrl(m.id, 'reminders');
      await send(m.email, `You’re all caught up — ${org.name}`, layout(`All caught up, ${m.name.split(' ')[0]}`,
        `Nothing in <b>${esc(org.name)}</b> is due today or tomorrow, overdue, or waiting for your review. This is what a quiet day looks like.`, '',
        `Test email from Settings → Account. Real reminders arrive on weekday mornings when something needs you.`), unsub);
      out.push(`test:${m.email}`);
    }
    // Daily reminder
    if ((weekday || opts.force) && (m.reminders || opts.force) && b && count) {
      if (opts.force || await claim(m, org, 'daily', today)) {
        const n = count;
        const body = section('Sent back to you', '#B42318', b.back)
          + section('Overdue', '#B42318', b.overdue, 'Was due')
          + section('Due today', '#B54708', b.today)
          + section('Due tomorrow', '#1170F3', b.soon)
          + section('Waiting for your review', '#6941C6', b.review);
        const unsub = await unsubUrl(m.id, 'reminders');
        const subj = b.overdue.length ? `${b.overdue.length} overdue · ${n} task${n > 1 ? 's' : ''} need you — ${org.name}` : `${n} task${n > 1 ? 's' : ''} need${n > 1 ? '' : 's'} you — ${org.name}`;
        try { await send(m.email, subj, layout(`Good morning, ${m.name.split(' ')[0]}`, `Here’s what needs you in <b>${esc(org.name)}</b> today.`, body,
          `You get this because you own or review tasks in ${esc(org.name)}. <a href="${unsub}" style="color:#98a2b3">Turn off daily reminders</a> or change it in Settings → Account.`), unsub); }
        catch (e) { if (!opts.force) await release(m, 'daily', today); throw e; }
        out.push(`daily:${m.email}`);
      }
    }
    // Monday summary for owners and admins
    if ((isMonday || opts.force) && (m.digest || opts.force) && (m.role === 'owner' || m.role === 'admin') && digest.size) {
      if (opts.force || await claim(m, org, 'digest', today)) {
        const rows = [...digest.values()].map(g => {
          const pct = g.total ? Math.round(g.done / g.total * 100) : 0;
          const behind = [...g.behind.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
            .map(([id, c]) => `${esc(members.find((x: any) => x.id === id)?.name || 'Unassigned')} (${c})`).join(', ');
          return `<tr><td style="padding:10px 0;border-top:1px solid #f2f4f7;font-size:14px"><b>${esc(g.name)}</b>
            <div style="color:#667085;font-size:12.5px">${g.done}/${g.total} done · ${g.review} in review · ${g.back} sent back${behind ? ` · behind: ${behind}` : ''}</div></td>
            <td style="padding:10px 0;border-top:1px solid #f2f4f7;text-align:right;vertical-align:top;font-size:14px;font-weight:800;color:${g.overdue ? '#B42318' : '#067647'}">${g.overdue ? `${g.overdue} overdue` : `${pct}%`}</td></tr>`;
        }).join('');
        const unsub = await unsubUrl(m.id, 'digest');
        try { await send(m.email, `Weekly close summary — ${MONTHS[closeIdx.m]} · ${org.name}`,
          layout(`${MONTHS[closeIdx.m]} close: where things stand`, `Monday summary for <b>${esc(org.name)}</b>.`, `<table style="width:100%;border-collapse:collapse">${rows}</table>`,
            `Sent to owners and admins every Monday. <a href="${unsub}" style="color:#98a2b3">Turn off the weekly summary</a> or change it in Settings → Account.`), unsub); }
        catch (e) { if (!opts.force) await release(m, 'digest', today); throw e; }
        out.push(`digest:${m.email}`);
      }
    }
  }
  return out;
}
// One email of each kind per person per day, even if the function runs twice.
async function release(m: any, kind: string, today: Date) {
  await db.from('email_log').delete().eq('member_id', m.id).eq('kind', kind).eq('sent_on', iso(today));
}
async function claim(m: any, org: any, kind: string, today: Date) {
  const { data, error } = await db.from('email_log').upsert({ member_id: m.id, org_id: org.id, kind, sent_on: iso(today) },
    { onConflict: 'member_id,kind,sent_on', ignoreDuplicates: true }).select('member_id');
  if (error) throw error;
  return (data || []).length > 0;
}

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type' } });
  const url = new URL(req.url);

  // One-click unsubscribe (GET from the link, POST from mail apps that support it)
  const unsub = url.searchParams.get('unsub');
  if (unsub) {
    const kind = url.searchParams.get('k') === 'digest' ? 'digest' : 'reminders';
    if (url.searchParams.get('t') !== await sign(unsub, kind)) return new Response('This link is not valid.', { status: 400 });
    await db.from('members').update({ [kind]: false }).eq('id', unsub);
    return new Response(`<!doctype html><meta name="viewport" content="width=device-width"><body style="font-family:sans-serif;padding:40px;text-align:center">
      <h2>You’re unsubscribed</h2><p>You won’t get ${kind === 'digest' ? 'the weekly summary' : 'daily reminders'} anymore. You can turn ${kind === 'digest' ? 'it' : 'them'} back on in MonthWise → Settings → Account.</p>
      <p><a href="${APP_URL}">Open MonthWise</a></p></body>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }

  try {
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    let onlyUser: string | undefined, force = false;
    if (body.test) {
      const token = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
      const { data } = await db.auth.getUser(token);
      if (!data?.user) return json({ error: 'Sign in to send yourself a test email.' }, 401);
      onlyUser = data.user.id; force = true;
    }
    if (!RESEND_KEY) return json({ error: 'Email sending is not set up yet (RESEND_API_KEY is missing).' }, 503);
    let q = db.from('organizations').select('*');
    if (onlyUser) {
      const { data: mine } = await db.from('members').select('org_id').eq('user_id', onlyUser);
      q = q.in('id', (mine || []).map((x: any) => x.org_id));
    }
    const { data: orgs, error } = await q;
    if (error) throw error;
    const sent: string[] = [], failed: string[] = [];
    for (const org of orgs || []) {
      if (!active(org, now)) continue;
      try { sent.push(...await runOrg(org, today, { onlyUser, force })); }
      catch (e) { console.error(org.id, e); failed.push(`${org.name}: ${(e as Error).message}`); }
    }
    return json({ sent: sent.length, failed, nothingToSend: !sent.length && !failed.length });
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
