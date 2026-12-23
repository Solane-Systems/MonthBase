// ─────────────────────────────────────────────────────────────────────────────
//  MonthBase data layer
//  One API, two backends:
//    • "cloud" – Supabase (real accounts, multi-user, real-time)  → config.js keys set
//    • "local" – browser storage demo mode (single device)         → config.js keys blank
//  The UI only talks to window.MonthWise, never to a backend directly.
// ─────────────────────────────────────────────────────────────────────────────
(function () {
  const CFG = window.MONTHWISE_CONFIG || {};
  // Captured before Supabase consumes the URL hash of a password-reset link.
  const RECOVERY = /type=recovery/.test(location.hash);
  // Result of an email link (confirmation, reset, invite), read before Supabase clears the URL.
  const LINK = (() => {
    const h = new URLSearchParams(location.hash.replace(/^#/, '')), q = new URLSearchParams(location.search);
    const err = h.get('error_description') || q.get('error_description');
    if (err) return { error: err.replace(/\+/g, ' '), code: h.get('error_code') || q.get('error_code') || '' };
    if (h.get('type') === 'signup' || h.get('type') === 'email') return { confirmed: true };
    return null;
  })();
  const PALETTE = ['#1170F3', '#0A4488', '#12B76A', '#F79009', '#7A5AF8', '#E5484D', '#0BA5EC', '#DD2590', '#15B79E', '#6172F3'];

  // ── Shared helpers ──────────────────────────────────────────────────────────
  function uuid() {
    if (window.crypto && crypto.randomUUID) { try { return crypto.randomUUID(); } catch (e) { /* insecure context */ } }
    const b = new Uint8Array(16); crypto.getRandomValues(b);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  function initialsOf(name) {
    const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
    return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  function colorFor(seed) {
    let h = 0; for (const ch of String(seed || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return PALETTE[h % PALETTE.length];
  }
  const normEmail = e => (e || '').trim().toLowerCase();

  // ── Sign-off rules ── mirrors the database trigger (supabase/migrations/004) so demo mode
  // and the app's instant updates behave exactly like the server.
  const isDone = v => v === 'DONE' || v === 'N/A';
  function applyStatusRules(old, patch) {
    const o = old || {}, n = { ...o, ...patch };
    const sendingBack = n.reviewerStatus === 'SENT_BACK' && o.reviewerStatus !== 'SENT_BACK';
    if (sendingBack && isDone(n.ownerStatus)) { n.ownerStatus = 'PENDING'; n.completionDate = ''; }
    else if (isDone(o.ownerStatus) && !isDone(n.ownerStatus) && isDone(o.reviewerStatus) && (n.reviewerStatus || '') === (o.reviewerStatus || '')) n.reviewerStatus = '';
    else if (isDone(n.ownerStatus) && !isDone(o.ownerStatus) && o.reviewerStatus === 'SENT_BACK' && n.reviewerStatus === 'SENT_BACK') { n.reviewerStatus = ''; }
    return n;
  }
  // Throws the same messages as the database when a change isn't allowed.
  function checkStatusChange(task, me, old, patch) {
    if (!task || !me) return;
    const adm = me.role === 'owner' || me.role === 'admin';
    const o = old || {}, n = { ...o, ...patch };
    const oOwn = o.ownerStatus || '', nOwn = n.ownerStatus || '', oRev = o.reviewerStatus || '', nRev = n.reviewerStatus || '';
    const sendingBack = nRev === 'SENT_BACK' && oRev !== 'SENT_BACK';
    if (nOwn !== oOwn && !(!task.ownerId || me.id === task.ownerId || adm)) throw new Error('Only the task owner can change its status');
    if (nRev !== oRev) {
      if (!task.reviewerId) { if (nRev) throw new Error('This task has no reviewer'); return; }
      if (me.id === task.ownerId && nRev) throw new Error('You can’t review your own task');
      if (!(me.id === task.reviewerId || adm)) throw new Error('Only the reviewer can approve or send back this task');
      if (isDone(nRev) && !isDone(nOwn)) throw new Error('The owner has to mark the task done before it can be approved');
      if (sendingBack && !isDone(oOwn)) throw new Error('There is nothing to send back until the owner marks the task done');
      if (sendingBack && !(n.reviewNote || '').trim()) throw new Error('Add a reason when sending a task back');
    }
  }
  const HIST_FIELDS = { ownerStatus: 'owner_status', reviewerStatus: 'reviewer_status', completionDate: 'completion_date', adjustedDeadline: 'adjusted_deadline', notes: 'notes', reviewNote: 'review_note' };
  const addDays = (d, n) => new Date(d.getTime() + n * 864e5);

  // Subscription / trial state for a workspace — the single source of truth the UI gates on.
  function accessOf(org) {
    if (!org) return { state: 'none', canWrite: false, daysLeft: 0 };
    const now = Date.now();
    const trialEnd = org.trialEndsAt ? new Date(org.trialEndsAt).getTime() : 0;
    const periodEnd = org.currentPeriodEnd ? new Date(org.currentPeriodEnd).getTime() : 0;
    const s = org.subscriptionStatus;
    if (s === 'active') return { state: 'active', canWrite: true, daysLeft: null };
    if (s === 'past_due') return { state: 'past_due', canWrite: true, daysLeft: null };
    if (s === 'canceled' && periodEnd > now) return { state: 'canceling', canWrite: true, daysLeft: Math.ceil((periodEnd - now) / 864e5) };
    if (s === 'trialing' && trialEnd > now) return { state: 'trial', canWrite: true, daysLeft: Math.max(1, Math.ceil((trialEnd - now) / 864e5)) };
    return { state: 'expired', canWrite: false, daysLeft: 0 };
  }
  // What the workspace's plan allows. During the free month everything is unlocked
  // (the trial uses CFG.trialPlan's limits). departments: null = unlimited.
  function limitsOf(org) {
    const a = accessOf(org);
    const planId = (a.state === 'trial' || a.state === 'expired') ? (CFG.trialPlan || 'firm') : org.plan;
    const p = (CFG.plans || []).find(x => x.id === planId) || (CFG.plans || [])[CFG.plans.length - 1] || {};
    return { planId, seats: p.seats || 5, departments: p.departments === undefined ? 1 : p.departments };
  }
  const seatLimit = org => limitsOf(org).seats;
  // Public web address of the app. Inside the iPhone app the page runs from capacitor://localhost,
  // so links that leave the device (invites, email confirmations, password resets) use config.appUrl.
  const IS_WEB = /^https?:$/.test(location.protocol);
  const WEB_BASE = IS_WEB ? `${location.origin}${location.pathname}` : (CFG.appUrl || '');
  function inviteUrl(token) {
    return `${WEB_BASE || CFG.appUrl}?invite=${encodeURIComponent(token)}`;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  LOCAL (demo) BACKEND — everything lives in localStorage on this device
  // ════════════════════════════════════════════════════════════════════════════
  function createLocal() {
    const KEY = 'monthwise:v1';
    const blank = () => ({ v: 2, users: [], session: null, orgs: [], members: [], departments: [], config: {}, monthTasks: {}, statuses: {}, history: [], requests: [], timeOff: [], goals: [] });
    let memory = null; // fallback when storage is blocked (private mode etc.)
    // Demo data saved before departments existed: move each company's tasks into a "General" department.
    const migrate = db => {
      if (db.v === 2) return db;
      db.departments = db.departments || [];
      db.orgs.forEach(o => {
        const d = { id: uuid(), orgId: o.id, name: 'General', color: PALETTE[0], sortOrder: 0, createdAt: o.createdAt };
        db.departments.push(d);
        db.monthTasks[o.id] = { [d.id]: db.monthTasks[o.id] || {} };
        const c = db.config[o.id] || {};
        ['cats', 'template'].forEach(k => { if (k in c) { c[`${k}:${d.id}`] = c[k]; delete c[k]; } });
      });
      db.members.forEach(m => { m.departments = m.departments || []; });
      db.v = 2; return db;
    };
    const read = () => {
      try { const raw = localStorage.getItem(KEY); return raw ? migrate({ ...blank(), v: 1, ...JSON.parse(raw) }) : (memory || blank()); }
      catch (e) { return memory || blank(); }
    };
    const write = db => { memory = db; try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* memory only */ } };
    const tx = fn => { const db = read(); const out = fn(db); write(db); return out; };
    const authListeners = new Set();
    const emitAuth = () => authListeners.forEach(cb => { try { cb(); } catch (e) { console.error(e); } });

    async function hash(pw) {
      try {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('mw-demo:' + pw));
        return [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
      } catch (e) { let h = 0; for (const c of pw) h = (h * 33 + c.charCodeAt(0)) >>> 0; return 'x' + h; }
    }
    const pubUser = u => u && ({ id: u.id, email: u.email, name: u.name });
    const claimByEmail = (db, user) => {
      db.members.forEach(m => { if (!m.userId && m.email && normEmail(m.email) === normEmail(user.email)) m.userId = user.id; });
    };

    // Sample company for previewing the app (?demo=1). Three logins, password demo1234:
    // alex@ (owner), priya@ (admin of the US entity) and jamie@ (team member, US entity) …@demo.monthbase.org.
    async function seedSample() {
      const db = blank(), now = new Date(), pw = await hash('demo1234');
      const iso = d => d.toISOString();
      const owner = { id: uuid(), email: 'alex@demo.monthbase.org', name: 'Alex Morgan', pw };
      const jamieU = { id: uuid(), email: 'jamie@demo.monthbase.org', name: 'Jamie Lee', pw };
      const priyaU = { id: uuid(), email: 'priya@demo.monthbase.org', name: 'Priya Shah', pw };
      db.users.push(owner, jamieU, priyaU); db.session = owner.id;
      const org = { id: uuid(), name: 'Harbor & Co.', useCase: 'accounting', deadlineMode: 'next', skipWeekends: true, plan: 'trial',
        subscriptionStatus: 'trialing', trialEndsAt: iso(addDays(now, 24)), currentPeriodEnd: null, createdAt: iso(addDays(now, -200)) };   // months of sample history
      db.orgs.push(org);
      const acc = { id: uuid(), orgId: org.id, name: 'Harbor & Co. (US)', color: PALETTE[0], sortOrder: 0, createdAt: org.createdAt };
      const ops = { id: uuid(), orgId: org.id, name: 'Harbor & Co. UK Ltd', color: PALETTE[2], sortOrder: 1, createdAt: org.createdAt };
      db.departments.push(acc, ops);
      const mem = (name, email, role, departments, userId) => {
        const m = { id: uuid(), orgId: org.id, userId: userId || null, name, email, initials: initialsOf(name), color: colorFor(name), role,
          departments, inviteToken: uuid(), createdAt: org.createdAt };
        db.members.push(m); return m;
      };
      const alex = mem('Alex Morgan', owner.email, 'owner', [], owner.id);
      const priya = mem('Priya Shah', priyaU.email, 'admin', [acc.id], priyaU.id);
      const jamie = mem('Jamie Lee', jamieU.email, 'member', [acc.id], jamieU.id);
      const sam = mem('Sam Ortiz', '', 'member', [ops.id], null);
      const cat = (n, i) => ({ name: n, color: ['#1170F3', '#12B76A', '#F79009', '#7A5AF8', '#E5484D'][i % 5] });
      const T = (name, category, ownerId, reviewerId, startDay, deadlineDay, more) => ({ id: uuid(), name, category, ownerId, reviewerId, startDay, deadlineDay, ...more });
      const tplAcc = [
        T('Bank reconciliation', 'Cash & Banking', jamie.id, alex.id, 1, 3, { dueMode: 'wd' }),     // 3rd working day
        T('Credit card reconciliation', 'Cash & Banking', jamie.id, null, 1, 5),
        T('Payroll journal entry', 'Payroll', priya.id, alex.id, 1, 4),
        T('Record accruals', 'Accruals & Journals', jamie.id, priya.id, 2, 6),
        T('Prepare P&L and balance sheet', 'Reporting', alex.id, null, 5, 10),
        T('Sales tax return', 'Reporting', priya.id, alex.id, 5, 20, { months: [2, 5, 8, 11] }),   // quarterly
      ];
      const tplOps = [
        T('Bank reconciliation (GBP)', 'Cash & Banking', sam.id, priya.id, 1, 2, { dueMode: 'wd' }),
        T('Intercompany reconciliation', 'Intercompany', sam.id, null, 1, 5),
        T('Management accounts', 'Reporting', priya.id, alex.id, 3, 8),
      ];
      db.config[org.id] = {
        ['cats:' + acc.id]: ['Cash & Banking', 'Payroll', 'Accruals & Journals', 'Reporting'].map(cat),
        ['template:' + acc.id]: tplAcc,
        ['cats:' + ops.id]: ['Cash & Banking', 'Intercompany', 'Reporting'].map(cat),
        ['template:' + ops.id]: tplOps,
        holidays: {},
      };
      // The month being closed now (deadlines next month), plus the five before it.
      const cur = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const ds = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(Math.max(1, Math.min(28, d))).padStart(2, '0')}`;
      db.monthTasks[org.id] = { [acc.id]: {}, [ops.id]: {} };
      const st = db.statuses[org.id] = {};
      for (let back = 5; back >= 0; back--) {
        const md = new Date(cur.getFullYear(), cur.getMonth() - back, 1), y = md.getFullYear(), m = md.getMonth();
        const due = new Date(y, m + 1, 1), dy = due.getFullYear(), dm = due.getMonth();
        [[acc.id, tplAcc], [ops.id, tplOps]].forEach(([dept, tpl]) => {
          db.monthTasks[org.id][dept][`${y}-${m}`] = tpl.map(t => ({ ...t }));
          tpl.forEach((t, i) => {
            if (t.months && !t.months.includes(m)) return;
            const k = `${y}-${m}-${t.id}`;
            if (back > 0) {   // past months: all closed, an occasional late one
              const late = (back + i) % 7 === 0;
              st[k] = { ownerStatus: 'DONE', reviewerStatus: t.reviewerId ? 'DONE' : '', completionDate: ds(dy, dm, late ? t.deadlineDay + 3 : t.deadlineDay - 1) };
            } else if (i === 0) st[k] = { ownerStatus: 'DONE', reviewerStatus: t.reviewerId ? 'DONE' : '', completionDate: ds(dy, dm, Math.min(now.getDate(), t.deadlineDay)) };
            else if (i === 1) st[k] = { ownerStatus: 'PENDING', notes: 'Waiting on the last statement.' };
            else if (i === 2 && t.reviewerId) st[k] = { ownerStatus: 'DONE', completionDate: ds(dy, dm, now.getDate()) };
          });
        });
      }
      // Time off and goals, around today.
      const dIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const day = n => dIso(addDays(now, n));
      const monday = addDays(now, -((now.getDay() + 6) % 7));
      const off = (member, kind, a, b, status, backup, note) => ({ id: uuid(), orgId: org.id, memberId: member.id, kind, start: day(a), end: day(b), status,
        backupId: backup ? backup.id : null, note: note || '', createdAt: iso(addDays(now, -3)) });
      db.timeOff = [
        off(jamie, 'vacation', 7, 11, 'approved', sam, 'Family trip'),
        off(priya, 'sick', -1, 0, 'approved', alex),
        off(sam, 'remote', 0, 2, 'approved', null, 'Working from home'),
        off(sam, 'personal', 16, 17, 'pending', null, 'Moving house'),
        off(alex, 'vacation', 22, 26, 'approved', priya),
      ];
      // Requests from finance to people outside it, for the close in progress.
      const rq = (to, title, dueIn, status, extra) => ({ id: uuid(), orgId: org.id, deptId: acc.id, fromMember: alex.id, toMember: to.id, title, details: '',
        dueDate: day(dueIn), taskId: null, taskYear: cur.getFullYear(), taskMonth: cur.getMonth(), status, answerNote: '', answerLink: '', backNote: '',
        createdAt: iso(addDays(now, -4)), ...(extra || {}) });
      db.requests = [
        rq(sam, 'Signed customer contracts for the month', -2, 'open', { details: 'All contracts signed this month, so we can bill them.', taskId: String(tplAcc[3].id) }),
        rq(jamie, 'Expense claims and receipts', 2, 'open', { taskId: String(tplAcc[1].id) }),
        rq(priya, 'Updated cost report for the Riverside project', 0, 'answered', { answerNote: 'Attached the updated report.', answerLink: 'https://example.com/cost-report', answeredAt: iso(addDays(now, -1)) }),
      ];
      const goal = (member, period, start, title, done) => ({ id: uuid(), orgId: org.id, memberId: member.id, period, periodStart: dIso(start), title, done: !!done,
        note: '', sortOrder: 0, createdAt: iso(addDays(now, -2)) });
      const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      db.goals = [
        goal(alex, 'week', monday, 'Review the flash report with the CFO', true),
        goal(alex, 'week', monday, 'Agree the audit timeline with the auditors'),
        goal(jamie, 'week', monday, 'Clear the bank reconciliation exceptions', true),
        goal(jamie, 'week', monday, 'Write down the AP accrual steps'),
        goal(priya, 'week', monday, 'Payroll journal reviewed by Wednesday'),
        goal(alex, 'month', firstOfMonth, 'Close the month by working day 5'),
        goal(jamie, 'month', firstOfMonth, 'Fewer than 10 open reconciling items', true),
        goal(sam, 'month', firstOfMonth, 'Intercompany balances agreed with the UK'),
      ];
      write(db);
    }

    // Who is signed in, in this company, and are they an owner/admin?
    const meIn = (db, orgId) => db.members.find(x => x.orgId === orgId && x.userId === db.session);
    const isAdm = m => !!m && (m.role === 'owner' || m.role === 'admin');
    const checkOff = (db, r) => {
      if (!r.start || !r.end || r.end < r.start) throw new Error('The end date has to be on or after the start date.');
      if (r.backupId && r.backupId === r.memberId) throw new Error('The backup has to be someone else');
    };

    return {
      mode: 'local',
      auth: {
        async getUser() { const db = read(); return pubUser(db.users.find(u => u.id === db.session)); },
        async signUp({ name, email, password }) {
          const pw = await hash(password);
          return tx(db => {
            if (db.users.some(u => normEmail(u.email) === normEmail(email))) throw new Error('An account with this email already exists. Try signing in.');
            const u = { id: uuid(), email: email.trim(), name: name.trim(), pw };
            db.users.push(u); db.session = u.id; claimByEmail(db, u);
            setTimeout(emitAuth);
            return { user: pubUser(u), needsConfirm: false };
          });
        },
        async signIn({ email, password }) {
          const pw = await hash(password);
          return tx(db => {
            const u = db.users.find(x => normEmail(x.email) === normEmail(email));
            if (!u || u.pw !== pw) throw new Error('Incorrect email or password.');
            db.session = u.id; claimByEmail(db, u); setTimeout(emitAuth);
            return pubUser(u);
          });
        },
        async signOut() { tx(db => { db.session = null; }); emitAuth(); },
        async resetPassword() { throw new Error('Password reset emails need the cloud backend. In demo mode, create a new account instead.'); },
        async updatePassword(pw) { const h = await hash(pw); tx(db => { const u = db.users.find(x => x.id === db.session); if (u) u.pw = h; }); },
        async updateProfile({ name }) { tx(db => { const u = db.users.find(x => x.id === db.session); if (u) u.name = name; }); },
        onChange(cb) { authListeners.add(cb); return () => authListeners.delete(cb); },
        async deleteAccount() {
          tx(db => {
            const uid = db.session;
            const owned = db.members.filter(m => m.userId === uid && m.role === 'owner').map(m => m.orgId);
            owned.forEach(id => purgeOrg(db, id));
            db.members = db.members.filter(m => m.userId !== uid);
            db.users = db.users.filter(u => u.id !== uid);
            db.session = null;
          });
          emitAuth();
        },
      },
      orgs: {
        async mine() {
          const db = read(); const uid = db.session; if (!uid) return [];
          return db.members.filter(m => m.userId === uid)
            .map(m => ({ member: { ...m }, org: db.orgs.find(o => o.id === m.orgId) }))
            .filter(x => x.org)
            .sort((a, b) => (a.org.createdAt < b.org.createdAt ? -1 : 1));
        },
        async create({ name, useCase, deadlineMode, ownerName, deptName }) {
          return tx(db => {
            const u = db.users.find(x => x.id === db.session);
            if (db.members.some(m => m.userId === u.id && m.role === 'owner')) throw new Error('You already own a company account. Each login can own one company.');
            const now = new Date();
            const org = {
              id: uuid(), name, useCase, deadlineMode, skipWeekends: true, plan: 'trial', subscriptionStatus: 'trialing',
              trialEndsAt: addDays(now, CFG.trialDays || 30).toISOString(), currentPeriodEnd: null, createdAt: now.toISOString(),
            };
            db.orgs.push(org);
            const nm = ownerName || u.name;
            db.members.push({ id: uuid(), orgId: org.id, userId: u.id, name: nm, email: u.email, initials: initialsOf(nm), color: PALETTE[0], role: 'owner', departments: [], inviteToken: uuid(), createdAt: now.toISOString() });
            db.departments.push({ id: uuid(), orgId: org.id, name: (deptName || '').trim() || 'General', color: PALETTE[0], sortOrder: 0, createdAt: now.toISOString() });
            return { ...org };
          });
        },
        async update(orgId, patch) { tx(db => { const o = db.orgs.find(x => x.id === orgId); if (o) Object.assign(o, patch); }); },
        async get(orgId) { return { ...read().orgs.find(o => o.id === orgId) }; },
        async remove(orgId) { tx(db => purgeOrg(db, orgId)); },
      },
      members: {
        async list(orgId) { return read().members.filter(m => m.orgId === orgId).map(m => ({ ...m })); },
        async add(orgId, { name, email, role, departments }) {
          return tx(db => {
            if (email && db.members.some(m => m.orgId === orgId && normEmail(m.email) === normEmail(email))) throw new Error('Someone with this email is already on the team.');
            const existing = email && db.users.find(u => normEmail(u.email) === normEmail(email));
            const m = { id: uuid(), orgId, userId: existing ? existing.id : null, name: name.trim(), email: (email || '').trim() || null, initials: initialsOf(name), color: colorFor(name + db.members.length), role: role || 'member', departments: departments || [], inviteToken: uuid(), createdAt: new Date().toISOString() };
            db.members.push(m); return { ...m };
          });
        },
        async update(id, patch) {
          tx(db => {
            const m = db.members.find(x => x.id === id); if (!m) return;
            if (m.role === 'owner' && patch.role && patch.role !== 'owner') throw new Error('The workspace owner cannot be demoted.');
            if (patch.role === 'owner' && m.role !== 'owner') throw new Error('There can only be one owner.');
            Object.assign(m, patch);
            if (patch.name && !patch.initials) m.initials = initialsOf(patch.name);
          });
        },
        async remove(id) {
          tx(db => {
            const m = db.members.find(x => x.id === id);
            if (m && m.role === 'owner') throw new Error('The workspace owner cannot be removed.');
            db.members = db.members.filter(x => x.id !== id);
          });
        },
        async inviteLink(member) { return inviteUrl(member.inviteToken); },
        async acceptInvite(token) {
          return tx(db => {
            const m = db.members.find(x => x.inviteToken === token);
            if (!m) throw new Error('This invite link is no longer valid.');
            if (m.userId && m.userId !== db.session) throw new Error('This invite has already been used.');
            if (db.members.some(x => x.orgId === m.orgId && x.userId === db.session && x.id !== m.id)) return m.orgId; // already a member
            const u = db.users.find(x => x.id === db.session);
            m.userId = db.session; if (!m.email && u) m.email = u.email;
            return m.orgId;
          });
        },
      },
      departments: {
        async list(orgId) { return read().departments.filter(d => d.orgId === orgId).sort((a, b) => a.sortOrder - b.sortOrder || (a.createdAt < b.createdAt ? -1 : 1)).map(d => ({ ...d })); },
        async create(orgId, { name, color }) {
          return tx(db => {
            const d = { id: uuid(), orgId, name: name.trim(), color: color || PALETTE[db.departments.length % PALETTE.length], sortOrder: db.departments.filter(x => x.orgId === orgId).length, createdAt: new Date().toISOString() };
            db.departments.push(d); return { ...d };
          });
        },
        async update(id, patch) { tx(db => { const d = db.departments.find(x => x.id === id); if (d) Object.assign(d, patch); }); },
        async remove(id) {
          tx(db => {
            const d = db.departments.find(x => x.id === id); if (!d) return;
            const mt = (db.monthTasks[d.orgId] || {})[id] || {};
            const st = db.statuses[d.orgId] || {};
            Object.values(mt).forEach(arr => arr.forEach(t => Object.keys(st).forEach(k => { if (k.endsWith('-' + t.id)) delete st[k]; })));
            if (db.monthTasks[d.orgId]) delete db.monthTasks[d.orgId][id];
            const c = db.config[d.orgId] || {}; delete c['cats:' + id]; delete c['template:' + id];
            db.members.forEach(m => { if (m.departments) m.departments = m.departments.filter(x => x !== id); });
            db.departments = db.departments.filter(x => x.id !== id);
          });
        },
      },
      config: {
        async load(orgId) { return { ...(read().config[orgId] || {}) }; },
        async save(orgId, key, value) { tx(db => { (db.config[orgId] = db.config[orgId] || {})[key] = value; }); },
      },
      // Month task lists, per department: { [deptId]: { 'YYYY-M': [tasks] } }
      tasks: {
        async loadYear(orgId, year) {
          const all = read().monthTasks[orgId] || {}; const out = {};
          Object.entries(all).forEach(([dept, months]) => {
            out[dept] = {};
            Object.keys(months).forEach(k => { if (k.startsWith(year + '-')) out[dept][k] = months[k].map(t => ({ ...t })); });
          });
          return out;
        },
        async saveMonth(orgId, deptId, y, m, arr) {
          tx(db => { const o = (db.monthTasks[orgId] = db.monthTasks[orgId] || {}); (o[deptId] = o[deptId] || {})[`${y}-${m}`] = arr.map(t => ({ ...t })); });
        },
        async ensureMonth(orgId, deptId, y, m, tpl) {
          tx(db => { const o = (db.monthTasks[orgId] = db.monthTasks[orgId] || {}); const mt = (o[deptId] = o[deptId] || {}); if (!mt[`${y}-${m}`]) mt[`${y}-${m}`] = tpl.map(t => ({ ...t })); });
        },
        async renameCategory(orgId, deptId, from, to) {
          tx(db => { Object.values(((db.monthTasks[orgId] || {})[deptId]) || {}).forEach(arr => arr.forEach(t => { if (t.category === from) t.category = to; })); });
        },
      },
      statuses: {
        async loadYear(orgId, year) {
          const all = read().statuses[orgId] || {}; const out = {};
          Object.keys(all).forEach(k => { if (k.startsWith(year + '-')) out[k] = { ...all[k] }; });
          return out;
        },
        async patch(orgId, deptId, y, m, taskId, patch) {
          tx(db => {
            const s = (db.statuses[orgId] = db.statuses[orgId] || {}); const k = `${y}-${m}-${taskId}`;
            const task = ((((db.monthTasks[orgId] || {})[deptId]) || {})[`${y}-${m}`] || []).find(t => String(t.id) === String(taskId));
            const me = db.members.find(x => x.orgId === orgId && x.userId === db.session);
            checkStatusChange(task, me, s[k], patch);
            const old = s[k] || {}, next = applyStatusRules(old, patch);
            s[k] = next;
            const adm = me && (me.role === 'owner' || me.role === 'admin');
            const h = (db.history = db.history || []);
            Object.entries(HIST_FIELDS).forEach(([f, col]) => {
              const ov = old[f] == null || old[f] === '' ? null : String(old[f]), nv = next[f] == null || next[f] === '' ? null : String(next[f]);
              if (ov !== nv) h.push({ orgId, y, m, taskId: String(taskId), field: col, old: ov, new: nv, memberId: me ? me.id : null, at: new Date().toISOString(),
                override: !!(adm && task && ((col === 'owner_status' && task.ownerId && me.id !== task.ownerId) || (col === 'reviewer_status' && task.reviewerId && me.id !== task.reviewerId))) });
            });
          });
        },
      },
      timeOff: {
        async list(orgId, from, to) {
          return (read().timeOff || []).filter(t => t.orgId === orgId && t.end >= from && t.start <= to).map(t => ({ ...t }))
            .sort((a, b) => a.start.localeCompare(b.start));
        },
        async add(orgId, rec) {
          return tx(db => {
            const me = meIn(db, orgId); if (!me) throw new Error('You are not part of this company account');
            if (!isAdm(me) && rec.memberId !== me.id) throw new Error('You can only request time off for yourself');
            const t = { id: uuid(), orgId, memberId: rec.memberId, kind: rec.kind || 'vacation', start: rec.start, end: rec.end, note: rec.note || '',
              backupId: rec.backupId || null, status: isAdm(me) ? (rec.status || 'approved') : 'pending', createdAt: new Date().toISOString() };
            checkOff(db, t); (db.timeOff = db.timeOff || []).push(t); return { ...t };
          });
        },
        async update(id, patch) {
          tx(db => {
            const t = (db.timeOff || []).find(x => x.id === id); if (!t) return;
            const me = meIn(db, t.orgId);
            if (!isAdm(me)) {
              if (!me || t.memberId !== me.id) throw new Error('You can only change your own time off');
              if (t.status !== 'pending') throw new Error('This time off has already been decided. Ask an admin to change it, or cancel it.');
              patch = { ...patch, status: 'pending' };
            }
            const next = { ...t, ...patch }; checkOff(db, next); Object.assign(t, next);
          });
        },
        async remove(id) {
          tx(db => {
            const t = (db.timeOff || []).find(x => x.id === id); if (!t) return;
            const me = meIn(db, t.orgId);
            if (!isAdm(me) && (!me || t.memberId !== me.id)) throw new Error('You can only cancel your own time off');
            db.timeOff = db.timeOff.filter(x => x.id !== id);
          });
        },
      },
      goals: {
        async list(orgId, period, periodStart) {
          const db = read(), me = meIn(db, orgId);
          return (db.goals || []).filter(g => g.orgId === orgId && g.period === period && g.periodStart === periodStart && (isAdm(me) || (me && g.memberId === me.id)))
            .map(g => ({ ...g })).sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
        },
        async add(orgId, rec) {
          return tx(db => {
            const me = meIn(db, orgId);
            if (!isAdm(me) && (!me || rec.memberId !== me.id)) throw new Error('You can only add your own goals');
            const g = { id: uuid(), orgId, memberId: rec.memberId, period: rec.period, periodStart: rec.periodStart, title: String(rec.title || '').trim(),
              done: false, note: rec.note || '', sortOrder: rec.sortOrder || 0, createdAt: new Date().toISOString() };
            if (!g.title) throw new Error('Type a goal first');
            (db.goals = db.goals || []).push(g); return { ...g };
          });
        },
        async update(id, patch) {
          tx(db => {
            const g = (db.goals || []).find(x => x.id === id); if (!g) return;
            const me = meIn(db, g.orgId);
            if (!isAdm(me) && (!me || g.memberId !== me.id)) throw new Error('You can only change your own goals');
            Object.assign(g, patch);
          });
        },
        async remove(id) {
          tx(db => {
            const g = (db.goals || []).find(x => x.id === id); if (!g) return;
            const me = meIn(db, g.orgId);
            if (!isAdm(me) && (!me || g.memberId !== me.id)) throw new Error('You can only remove your own goals');
            db.goals = db.goals.filter(x => x.id !== id);
          });
        },
      },
      // Requests to anyone in the company for what the close needs. Managers of the asking entity
      // create, accept, send back or cancel them; the person asked answers.
      requests: {
        async list(orgId) {
          const db = read(); const me = meIn(db, orgId);
          return (db.requests || []).filter(r => r.orgId === orgId && (me && (me.role === 'owner' || r.toMember === me.id || r.fromMember === me.id
            || (isAdm(me) && (!(me.departments || []).length || me.departments.includes(r.deptId)))))).map(r => ({ ...r }));
        },
        async add(orgId, rec) {
          return tx(db => {
            const me = meIn(db, orgId); if (!isAdm(me)) throw new Error('Only owners and admins can send requests');
            if (!rec.title || !rec.title.trim()) throw new Error('Say what you need');
            if (!rec.toMember) throw new Error('Choose who to ask');
            const r = { id: uuid(), orgId, deptId: rec.deptId, fromMember: me.id, toMember: rec.toMember, title: rec.title.trim(), details: rec.details || '',
              dueDate: rec.dueDate, taskId: rec.taskId || null, taskYear: rec.taskYear ?? null, taskMonth: rec.taskMonth ?? null, status: 'open',
              answerNote: '', answerLink: '', backNote: '', createdAt: new Date().toISOString() };
            (db.requests = db.requests || []).push(r); return { ...r };
          });
        },
        async update(id, patch) {
          tx(db => {
            const r = (db.requests || []).find(x => x.id === id); if (!r) return;
            const me = meIn(db, r.orgId); const mgr = isAdm(me);
            if (!mgr) {
              if (!me || r.toMember !== me.id) throw new Error('You can only answer requests sent to you');
              if (r.status !== 'open') throw new Error('This request has already been answered');
              if (patch.status !== 'answered') throw new Error('You can only answer this request');
            }
            Object.assign(r, patch);
            if (patch.status === 'answered') r.answeredAt = new Date().toISOString();
            if (patch.status === 'done') r.doneAt = new Date().toISOString();
          });
        },
        async remove(id) { tx(db => { db.requests = (db.requests || []).filter(x => x.id !== id); }); },
      },
      notifications: {
        async setPrefs(orgId, prefs) {
          tx(db => { const me = db.members.find(x => x.orgId === orgId && x.userId === db.session); if (me) Object.assign(me, Object.fromEntries(Object.entries(prefs).filter(([, v]) => v != null).map(([k, v]) => [k === 'every' ? 'remindEvery' : k, v]))); });
        },
        async sendTest() { throw new Error('Emails are sent from the live app, not in demo mode.'); },
      },
      history: {
        async list(orgId, y, m, taskId) {
          return (read().history || []).filter(h => h.orgId === orgId && h.y === y && h.m === m && h.taskId === String(taskId)).reverse().slice(0, 50);
        },
      },
      // Other tabs on this device write to the same storage → treat as "real-time".
      subscribe(orgId, onChange) {
        const h = e => { if (e.key === KEY) onChange(); };
        window.addEventListener('storage', h);
        return () => window.removeEventListener('storage', h);
      },
      billing: {
        async subscribe(org, planId) {
          await this._activate(org.id, planId); return { activated: true };
        },
        async _activate(orgId, planId) {
          tx(db => { const o = db.orgs.find(x => x.id === orgId); if (o) { o.plan = planId; o.subscriptionStatus = 'active'; o.currentPeriodEnd = addDays(new Date(), 30).toISOString(); } });
        },
        async cancel(orgId) {
          tx(db => { const o = db.orgs.find(x => x.id === orgId); if (o) { o.subscriptionStatus = 'canceled'; } });
        },
      },
      async resetDemo() { try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ } memory = null; },
      seedSample,
    };

    function purgeOrg(db, orgId) {
      db.orgs = db.orgs.filter(o => o.id !== orgId);
      db.members = db.members.filter(m => m.orgId !== orgId);
      db.departments = db.departments.filter(d => d.orgId !== orgId);
      delete db.config[orgId]; delete db.monthTasks[orgId]; delete db.statuses[orgId];
      db.timeOff = (db.timeOff || []).filter(t => t.orgId !== orgId); db.requests = (db.requests || []).filter(r => r.orgId !== orgId); db.goals = (db.goals || []).filter(g => g.orgId !== orgId);
    }
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  CLOUD BACKEND — Supabase (see supabase/schema.sql)
  // ════════════════════════════════════════════════════════════════════════════
  function createCloud() {
    const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
    const MEMBER_COLS = 'id,org_id,user_id,name,email,initials,color,role,departments,reminders,digest,created_at';
    const check = ({ data, error }) => { if (error) throw error; return data; };
    const orgFromRow = r => r && ({
      id: r.id, name: r.name, useCase: r.use_case, deadlineMode: r.deadline_mode, skipWeekends: r.skip_weekends, yearEnd: r.year_end_month ?? 11,
      plan: r.plan, subscriptionStatus: r.subscription_status, trialEndsAt: r.trial_ends_at, currentPeriodEnd: r.current_period_end, createdAt: r.created_at,
    });
    const memberFromRow = r => ({ id: r.id, orgId: r.org_id, userId: r.user_id, name: r.name, email: r.email, initials: r.initials, color: r.color, role: r.role, departments: r.departments || [], reminders: r.reminders !== false, digest: r.digest !== false, remindEvery: r.remind_every || 'daily', createdAt: r.created_at });
    const deptFromRow = r => ({ id: r.id, orgId: r.org_id, name: r.name, color: r.color, sortOrder: r.sort_order, createdAt: r.created_at });
    const taskFromRow = r => ({ id: r.task_id, name: r.name, category: r.category || '', ownerId: r.owner_id, reviewerId: r.reviewer_id, startDay: r.start_day, deadlineDay: r.deadline_day, dueMode: r.due_mode || 'day', months: r.months && r.months.length ? r.months : null });
    const taskToRow = (orgId, deptId, y, m, t, i) => ({ org_id: orgId, dept_id: deptId, year: y, month: m, task_id: String(t.id), name: t.name, category: t.category || '', owner_id: t.ownerId || null, reviewer_id: t.reviewerId || null, start_day: t.startDay, deadline_day: t.deadlineDay, due_mode: t.dueMode === 'wd' ? 'wd' : 'day', months: t.months && t.months.length ? t.months : null, sort_order: i + 1, updated_at: new Date().toISOString() });
    const ST = { ownerStatus: 'owner_status', reviewerStatus: 'reviewer_status', completionDate: 'completion_date', adjustedDeadline: 'adjusted_deadline', notes: 'notes', reviewNote: 'review_note' };
    const statusFromRow = r => { const o = {}; Object.entries(ST).forEach(([k, c]) => { o[k] = r[c]; }); return o; };
    const OFF = { memberId: 'member_id', kind: 'kind', start: 'start_date', end: 'end_date', note: 'note', status: 'status', backupId: 'backup_id' };
    const RQ = { toMember: 'to_member', title: 'title', details: 'details', dueDate: 'due_date', status: 'status', answerNote: 'answer_note', answerLink: 'answer_link', backNote: 'back_note', taskId: 'task_id', taskYear: 'task_year', taskMonth: 'task_month' };
    const rqFromRow = r => ({ id: r.id, orgId: r.org_id, deptId: r.dept_id, fromMember: r.from_member, toMember: r.to_member, title: r.title, details: r.details || '',
      dueDate: r.due_date, taskId: r.task_id, taskYear: r.task_year, taskMonth: r.task_month, status: r.status, answerNote: r.answer_note || '', answerLink: r.answer_link || '',
      backNote: r.back_note || '', answeredAt: r.answered_at, doneAt: r.done_at, createdAt: r.created_at });
    const offFromRow = r => ({ id: r.id, orgId: r.org_id, memberId: r.member_id, kind: r.kind, start: r.start_date, end: r.end_date, note: r.note || '', status: r.status,
      backupId: r.backup_id, decidedAt: r.decided_at, createdAt: r.created_at });
    const goalFromRow = r => ({ id: r.id, orgId: r.org_id, memberId: r.member_id, period: r.period, periodStart: r.period_start, title: r.title, done: r.done,
      note: r.note || '', sortOrder: r.sort_order, createdAt: r.created_at });
    const userOf = u => u && ({ id: u.id, email: u.email, name: (u.user_metadata && u.user_metadata.name) || u.email.split('@')[0] });
    const redirect = () => WEB_BASE || undefined;

    return {
      mode: 'cloud',
      client: sb,
      auth: {
        async getUser() { const { data } = await sb.auth.getSession(); return userOf(data.session && data.session.user); },
        async signUp({ name, email, password }) {
          const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name }, emailRedirectTo: redirect() } });
          if (error) throw error;
          return { user: userOf(data.user), needsConfirm: !data.session };
        },
        async signIn({ email, password }) {
          const { data, error } = await sb.auth.signInWithPassword({ email, password });
          if (error) throw new Error(/invalid/i.test(error.message) ? 'Incorrect email or password.' : error.message);
          return userOf(data.user);
        },
        async signOut() { await sb.auth.signOut(); },
        async resetPassword(email) { check(await sb.auth.resetPasswordForEmail(email, { redirectTo: redirect() })); },
        async updatePassword(password) { check(await sb.auth.updateUser({ password })); },
        async updateProfile({ name }) { check(await sb.auth.updateUser({ data: { name } })); },
        onChange(cb) { const { data } = sb.auth.onAuthStateChange(() => cb()); return () => data.subscription.unsubscribe(); },
        async deleteAccount() { check(await sb.rpc('delete_my_account')); await sb.auth.signOut(); },
      },
      orgs: {
        async mine() {
          await sb.rpc('claim_invites'); // join any workspace that invited this email
          const { data: s } = await sb.auth.getSession(); const uid = s.session && s.session.user.id;
          const rows = check(await sb.from('members').select(MEMBER_COLS + ',organizations(*)').eq('user_id', uid));
          return rows.map(r => ({ member: memberFromRow(r), org: orgFromRow(r.organizations) })).filter(x => x.org)
            .sort((a, b) => (a.org.createdAt < b.org.createdAt ? -1 : 1));
        },
        async create({ name, useCase, deadlineMode, ownerName, deptName }) {
          const id = check(await sb.rpc('create_organization', { p_name: name, p_use_case: useCase, p_deadline_mode: deadlineMode, p_owner_name: ownerName, p_initials: initialsOf(ownerName), p_color: PALETTE[0], p_dept_name: deptName || 'General' }));
          return orgFromRow(check(await sb.from('organizations').select('*').eq('id', id).single()));
        },
        async update(orgId, patch) {
          const row = {};
          if ('name' in patch) row.name = patch.name;
          if ('useCase' in patch) row.use_case = patch.useCase;
          if ('deadlineMode' in patch) row.deadline_mode = patch.deadlineMode;
          if ('skipWeekends' in patch) row.skip_weekends = patch.skipWeekends;
          if ('yearEnd' in patch) row.year_end_month = patch.yearEnd;
          check(await sb.from('organizations').update(row).eq('id', orgId));
        },
        async get(orgId) { return orgFromRow(check(await sb.from('organizations').select('*').eq('id', orgId).single())); },
        async remove(orgId) { check(await sb.rpc('delete_organization', { p_org: orgId })); },
      },
      members: {
        async list(orgId) { return check(await sb.from('members').select(MEMBER_COLS).eq('org_id', orgId).order('created_at')).map(memberFromRow); },
        async add(orgId, { name, email, role, departments }) {
          const row = { org_id: orgId, name: name.trim(), email: (email || '').trim() || null, initials: initialsOf(name), color: colorFor(name + Date.now()), role: role || 'member', departments: departments || [] };
          const { data, error } = await sb.from('members').insert(row).select(MEMBER_COLS).single();
          if (error) throw new Error(/duplicate|unique/i.test(error.message) ? 'Someone with this email is already on the team.' : error.message);
          return memberFromRow(data);
        },
        async update(id, patch) {
          const row = {};
          ['name', 'email', 'initials', 'color', 'role', 'departments'].forEach(k => { if (k in patch) row[k] = patch[k]; });
          if (patch.name && !patch.initials) row.initials = initialsOf(patch.name);
          check(await sb.from('members').update(row).eq('id', id));
        },
        async remove(id) { check(await sb.from('members').delete().eq('id', id)); },
        async inviteLink(member) { return inviteUrl(check(await sb.rpc('get_invite_token', { p_member: member.id }))); },
        async acceptInvite(token) { return check(await sb.rpc('accept_invite', { p_token: token })); },
      },
      departments: {
        async list(orgId) { return check(await sb.from('departments').select('*').eq('org_id', orgId).order('sort_order').order('created_at')).map(deptFromRow); },
        async create(orgId, { name, color, sortOrder }) {
          return deptFromRow(check(await sb.from('departments').insert({ org_id: orgId, name: name.trim(), color: color || PALETTE[Math.floor(Math.random() * PALETTE.length)], sort_order: sortOrder || 0 }).select('*').single()));
        },
        async update(id, patch) {
          const row = {}; if ('name' in patch) row.name = patch.name; if ('color' in patch) row.color = patch.color; if ('sortOrder' in patch) row.sort_order = patch.sortOrder;
          check(await sb.from('departments').update(row).eq('id', id));
        },
        async remove(id) {  // tasks and statuses are removed by the database (on delete cascade)
          const d = check(await sb.from('departments').select('org_id').eq('id', id).single());
          check(await sb.from('departments').delete().eq('id', id));
          await sb.from('org_config').delete().eq('org_id', d.org_id).in('key', ['cats:' + id, 'template:' + id]);
        },
      },
      config: {
        async load(orgId) {
          const out = {}; check(await sb.from('org_config').select('key,value').eq('org_id', orgId)).forEach(r => { out[r.key] = r.value; });
          return out;
        },
        async save(orgId, key, value) { check(await sb.from('org_config').upsert({ org_id: orgId, key, value, updated_at: new Date().toISOString() }, { onConflict: 'org_id,key' })); },
      },
      tasks: {
        async loadYear(orgId, year) {
          const out = {};
          check(await sb.from('month_tasks').select('*').eq('org_id', orgId).eq('year', year).order('sort_order'))
            .forEach(r => { const d = (out[r.dept_id] = out[r.dept_id] || {}); (d[`${r.year}-${r.month}`] = d[`${r.year}-${r.month}`] || []).push(taskFromRow(r)); });
          return out;
        },
        async saveMonth(orgId, deptId, y, m, arr, removedIds) {
          if (removedIds && removedIds.length) check(await sb.from('month_tasks').delete().eq('org_id', orgId).eq('dept_id', deptId).eq('year', y).eq('month', m).in('task_id', removedIds.map(String)));
          if (arr.length) check(await sb.from('month_tasks').upsert(arr.map((t, i) => taskToRow(orgId, deptId, y, m, t, i)), { onConflict: 'org_id,year,month,task_id' }));
        },
        // A month nobody has opened yet is copied from the entity's saved template on the server,
        // so members (who can't change tasks) can open it too.
        async ensureMonth(orgId, deptId, y, m, tpl) {
          if (!tpl.length) return;
          check(await sb.rpc('ensure_month', { p_org: orgId, p_dept: deptId, p_year: y, p_month: m }));
        },
        async renameCategory(orgId, deptId, from, to) { check(await sb.from('month_tasks').update({ category: to }).eq('org_id', orgId).eq('dept_id', deptId).eq('category', from)); },
      },
      statuses: {
        async loadYear(orgId, year) {
          const out = {};
          check(await sb.from('task_statuses').select('*').eq('org_id', orgId).eq('year', year))
            .forEach(r => { out[`${r.year}-${r.month}-${r.task_id}`] = statusFromRow(r); });
          return out;
        },
        async patch(orgId, deptId, y, m, taskId, patch) {
          const row = { org_id: orgId, dept_id: deptId, year: y, month: m, task_id: String(taskId), updated_at: new Date().toISOString() };
          Object.entries(ST).forEach(([k, c]) => { if (k in patch) row[c] = k === 'completionDate' ? (patch[k] || null) : patch[k]; });
          check(await sb.from('task_statuses').upsert(row, { onConflict: 'org_id,year,month,task_id' }));
        },
      },
      history: {
        async list(orgId, y, m, taskId) {
          return check(await sb.from('status_history').select('*').eq('org_id', orgId).eq('year', y).eq('month', m).eq('task_id', String(taskId))
            .order('created_at', { ascending: false }).limit(50))
            .map(r => ({ field: r.field, old: r.old_value, new: r.new_value, memberId: r.member_id, at: r.created_at, override: r.override }));
        },
      },
      timeOff: {
        async list(orgId, from, to) {
          return check(await sb.from('time_off').select('*').eq('org_id', orgId).lte('start_date', to).gte('end_date', from).order('start_date')).map(offFromRow);
        },
        async add(orgId, rec) {
          return offFromRow(check(await sb.from('time_off').insert({ org_id: orgId, member_id: rec.memberId, kind: rec.kind || 'vacation', start_date: rec.start, end_date: rec.end,
            note: rec.note || null, backup_id: rec.backupId || null, status: rec.status || 'approved' }).select().single()));
        },
        async update(id, patch) {
          const row = {}; Object.entries(OFF).forEach(([k, c]) => { if (k in patch) row[c] = patch[k] === '' ? null : patch[k]; });
          check(await sb.from('time_off').update(row).eq('id', id));
        },
        async remove(id) { check(await sb.from('time_off').delete().eq('id', id)); },
      },
      goals: {
        async list(orgId, period, periodStart) {
          return check(await sb.from('goals').select('*').eq('org_id', orgId).eq('period', period).eq('period_start', periodStart)
            .order('sort_order').order('created_at')).map(goalFromRow);
        },
        async add(orgId, rec) {
          return goalFromRow(check(await sb.from('goals').insert({ org_id: orgId, member_id: rec.memberId, period: rec.period, period_start: rec.periodStart,
            title: String(rec.title || '').trim(), note: rec.note || null, sort_order: rec.sortOrder || 0 }).select().single()));
        },
        async update(id, patch) {
          const row = {}; ['title', 'done', 'note'].forEach(k => { if (k in patch) row[k] = patch[k]; });
          check(await sb.from('goals').update(row).eq('id', id));
        },
        async remove(id) { check(await sb.from('goals').delete().eq('id', id)); },
      },
      requests: {
        async list(orgId) { return check(await sb.from('requests').select('*').eq('org_id', orgId).order('due_date')).map(rqFromRow); },
        async add(orgId, rec) {
          const r = rqFromRow(check(await sb.from('requests').insert({ org_id: orgId, dept_id: rec.deptId, to_member: rec.toMember, title: rec.title.trim(),
            details: rec.details || null, due_date: rec.dueDate, task_id: rec.taskId || null, task_year: rec.taskYear ?? null, task_month: rec.taskMonth ?? null })
            .select().single()));
          // Email the person straight away (best effort: the daily update reminds them too).
          try {
            const { data } = await sb.auth.getSession();
            await fetch(`${CFG.supabaseUrl}/functions/v1/daily-reminders`, { method: 'POST', body: JSON.stringify({ notifyRequest: r.id }),
              headers: { 'Content-Type': 'application/json', apikey: CFG.supabaseAnonKey, Authorization: `Bearer ${data.session?.access_token || ''}` } });
          } catch (e) { console.warn('request email', e); }
          return r;
        },
        async update(id, patch) {
          const row = {}; for (const [k, c] of Object.entries(RQ)) if (k in patch) row[c] = patch[k];
          check(await sb.from('requests').update(row).eq('id', id));
        },
        async remove(id) { check(await sb.from('requests').delete().eq('id', id)); },
      },
      notifications: {
        async setPrefs(orgId, { reminders, digest, every }) { check(await sb.rpc('set_my_email_prefs', { p_org: orgId, p_reminders: reminders ?? null, p_digest: digest ?? null, p_every: every ?? null })); },
        async sendTest() {
          const { data } = await sb.auth.getSession();
          const r = await fetch(`${CFG.supabaseUrl}/functions/v1/daily-reminders`, {
            method: 'POST', body: JSON.stringify({ test: true }),
            headers: { 'Content-Type': 'application/json', apikey: CFG.supabaseAnonKey, Authorization: `Bearer ${data.session?.access_token || ''}` },
          });
          const out = await r.json().catch(() => ({}));
          if (!r.ok || out.error) throw new Error(out.error || `Could not send (${r.status})`);
          if (out.failed && out.failed.length) throw new Error(out.failed[0]);
          return out;
        },
      },
      subscribe(orgId, onChange) {
        const ch = sb.channel('org-' + orgId);
        ['task_statuses', 'month_tasks', 'org_config', 'organizations', 'departments'].forEach(table => {
          ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: table === 'organizations' ? `id=eq.${orgId}` : `org_id=eq.${orgId}` }, () => onChange(table));
        });
        ch.subscribe();
        return () => sb.removeChannel(ch);
      },
      billing: {
        async subscribe(org, planId, interval, email) {
          const url = (CFG.paymentLinks || {})[`${planId}_${interval}`];
          if (!url) throw new Error('Billing is not configured yet. Add your Stripe Payment Links to config.js.');
          const q = `client_reference_id=${encodeURIComponent(org.id)}${email ? `&prefilled_email=${encodeURIComponent(email)}` : ''}`;
          location.href = url + (url.includes('?') ? '&' : '?') + q;
          return { redirected: true };
        },
      },
    };
  }

  // Preview switch: ?demo=1 opens a sample company, ?demo=fresh starts empty (sign up like a new
  // customer), ?demo=off returns to the real app. Demo data lives only in this browser.
  const demoParam = new URLSearchParams(location.search).get('demo');
  let demo = false;
  try {
    if (demoParam === 'off') localStorage.removeItem('mw-demo');
    else if (demoParam) localStorage.setItem('mw-demo', '1');
    demo = localStorage.getItem('mw-demo') === '1';
  } catch (e) { demo = !!demoParam && demoParam !== 'off'; }
  if (demoParam) { const u = new URL(location.href); u.searchParams.delete('demo'); history.replaceState(null, '', u.pathname + u.search + u.hash); }

  const cloud = !demo && !!(CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase);
  const api = cloud ? createCloud() : createLocal();
  api.demo = demo;
  if (demo && demoParam === 'fresh') api.resetDemo();
  else if (demo && demoParam && demoParam !== 'off') api.ready = api.seedSample();
  Object.assign(api, { applyStatusRules, uuid, initialsOf, colorFor, accessOf, limitsOf, seatLimit, PALETTE, recovery: RECOVERY && cloud, emailLink: cloud ? LINK : null });
  window.MonthWise = api;
})();
