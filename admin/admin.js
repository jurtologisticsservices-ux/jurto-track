// JURTO Ops Console. Plain JS on Supabase; every read and write goes through the admin row-level-security
// rules in the database, so only accounts in admin_users can see or change anything.
'use strict';

const SB_URL = 'https://nflgbrdrtsrdvqrjcwmh.supabase.co';
const SB_KEY = 'sb_publishable_yq-Sc5bxBlcS73lDfZpmlg_RMtybD3m';
const TRACK_BASE = new URL('../', location.href).href; // site root, whichever domain the console is opened on
const CHENNAI = [13.0827, 80.2707];
// Read the email-link result before the Supabase client tidies the address bar.
const LINK = new URLSearchParams(location.hash.replace(/^#/, ''));
const RECOVERY = LINK.get('type') === 'recovery';
const LINK_ERROR = LINK.get('error_description');
const sb = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

/* ---------------- helpers ---------------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => Number(v ?? 0) || 0;
const rupees = (v) => '₹' + Math.round(num(v)).toLocaleString('en-IN');
const rupees2 = (v) => '₹' + num(v).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const shortId = (id) => String(id || '').slice(0, 8).toUpperCase();
const name = (p) => (p ? [p.first_name, p.last_name].filter(Boolean).join(' ').trim() : '') || '—';
const initial = (p) => (name(p).trim()[0] || 'J').toUpperCase();
const fmtTime = (ts) => (ts ? new Date(ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '—');
const fmtDate = (ts) => (ts ? new Date(ts).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '—');
function ago(ts) {
  if (!ts) return '—';
  const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  return Math.floor(s / 86400) + ' d ago';
}
const STATUS = { pending: 'Finding driver', scheduled: 'Scheduled', accepted: 'Driver assigned', in_transit: 'In transit', completed: 'Delivered', cancelled: 'Cancelled' };
const chip = (st, label) => `<span class="chip ${esc(st)}">${esc(label ?? STATUS[st] ?? st)}</span>`;
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message || String(error));
  return data;
}

/* ---------------- state ---------------- */
const S = { user: null, admin: null, route: 'dashboard', dash: null, vtypes: {}, channel: null, live: false, maps: [], charts: [], cleanup: [] };

/* ---------------- toasts / modal / drawer ---------------- */
function toast(msg, kind = '') {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; document.body.append(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.innerHTML = msg;
  box.append(t);
  setTimeout(() => t.remove(), 4200);
}
const fail = (e) => toast(esc(e?.message || e), 'bad');

function ensureOverlay() {
  if ($('#scrim')) return;
  document.body.insertAdjacentHTML('beforeend', `
    <div class="scrim" id="scrim"></div>
    <aside class="drawer" id="drawer"><div class="dh"><h3 id="dtitle"></h3><span id="dhead"></span><button class="x" id="dclose" aria-label="Close">×</button></div><div class="db" id="dbody"></div></aside>
    <div class="modal" id="modal"></div>`);
  $('#scrim').onclick = () => { closeDrawer(); closeModal(); };
  $('#dclose').onclick = closeDrawer;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModal(); closeDrawer(); } });
}
function openDrawer(title, head = '') {
  ensureOverlay();
  $('#dtitle').textContent = title;
  $('#dhead').innerHTML = head;
  $('#dbody').innerHTML = '<div class="skeleton" style="height:120px"></div><div class="skeleton" style="height:200px"></div>';
  $('#drawer').classList.add('on');
  $('#scrim').classList.add('on');
  return $('#dbody');
}
function closeDrawer() { $('#drawer')?.classList.remove('on'); if (!$('#modal')?.classList.contains('on')) $('#scrim')?.classList.remove('on'); }
function closeModal() { $('#modal')?.classList.remove('on'); if (!$('#drawer')?.classList.contains('on')) $('#scrim')?.classList.remove('on'); }

// ask({title, text, fields:[{name,label,type,value,options,placeholder}], ok, danger}) -> values or null
function ask({ title, text = '', fields = [], ok = 'Confirm', danger = false, good = false }) {
  ensureOverlay();
  return new Promise((resolve) => {
    const m = $('#modal');
    m.innerHTML = `<h3>${esc(title)}</h3>${text ? `<p>${text}</p>` : ''}
      ${fields.map((f) => `<label class="field"><span>${esc(f.label)}</span>${
        f.type === 'select'
          ? `<select class="input" name="${f.name}">${f.options.map((o) => `<option value="${esc(o[0])}" ${o[0] === f.value ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>`
          : f.type === 'textarea'
            ? `<textarea class="input" name="${f.name}" placeholder="${esc(f.placeholder || '')}">${esc(f.value || '')}</textarea>`
            : `<input class="input" name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" placeholder="${esc(f.placeholder || '')}">`
      }</label>`).join('')}
      <div class="err" id="merr"></div>
      <div class="actions"><button class="btn ghost" data-a="no">Cancel</button><button class="btn ${danger ? 'bad' : good ? 'good' : 'primary'}" data-a="yes">${esc(ok)}</button></div>`;
    m.classList.add('on');
    $('#scrim').classList.add('on');
    const first = $('input,select,textarea', m);
    if (first) setTimeout(() => first.focus(), 50);
    const done = (v) => { m.onclick = null; closeModal(); resolve(v); };
    m.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'no') done(null);
      if (a === 'yes') {
        const vals = {};
        for (const f of fields) {
          const v = $(`[name="${f.name}"]`, m).value.trim();
          if (f.required && !v) { $('#merr', m).textContent = f.label + ' is required'; return; }
          vals[f.name] = v;
        }
        done(vals);
      }
    };
  });
}

/* ---------------- auth ---------------- */
function renderLogin(msg = '') {
  stopLive();
  $('#app').innerHTML = `
  <div class="login"><form class="login-card" id="lf">
    <div class="brand"><div class="logo"><img src="logo.png" alt="" width="38" height="38"></div><div><b>JURTO</b><small>Admin</small></div></div>
    <h1>Welcome back</h1><p>Sign in with your JURTO admin account.</p>
    <label class="field"><span>Email</span><input class="input" name="email" type="email" autocomplete="username" required></label>
    <label class="field"><span>Password</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>
    <div class="err" id="lerr">${esc(msg)}</div>
    <button class="btn primary block" id="lbtn">Sign in</button>
    <p style="margin:16px 0 0;text-align:center"><a href="#" id="forgot" class="muted small">Forgot password?</a></p>
  </form></div>`;
  $('#lf').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    $('#lbtn').disabled = true;
    $('#lerr').textContent = '';
    const { error } = await sb.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') });
    $('#lbtn').disabled = false;
    if (error) return ($('#lerr').textContent = error.message === 'Invalid login credentials' ? 'Wrong email or password' : error.message);
    boot();
  };
  $('#forgot').onclick = async (e) => {
    e.preventDefault();
    const email = $('[name=email]').value.trim();
    if (!email) return ($('#lerr').textContent = 'Type your email first');
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split('#')[0] });
    $('#lerr').textContent = error ? error.message : 'Reset link sent to ' + email + '. Open it once, on this device.';
  };
}

function renderSetPassword(msg = '') {
  stopLive();
  $('#app').innerHTML = `
  <div class="login"><form class="login-card" id="pf">
    <div class="brand"><div class="logo"><img src="logo.png" alt="" width="38" height="38"></div><div><b>JURTO</b><small>Admin</small></div></div>
    <h1>Set a new password</h1><p>Choose a password with at least 8 characters.</p>
    <label class="field"><span>New password</span><input class="input" name="p1" type="password" autocomplete="new-password" minlength="8" required></label>
    <label class="field"><span>Type it again</span><input class="input" name="p2" type="password" autocomplete="new-password" minlength="8" required></label>
    <div class="err" id="perr">${esc(msg)}</div>
    <button class="btn primary block" id="pbtn">Save password</button>
  </form></div>`;
  $('#pf').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (f.get('p1') !== f.get('p2')) return ($('#perr').textContent = 'The two passwords are not the same');
    $('#pbtn').disabled = true;
    const { error } = await sb.auth.updateUser({ password: f.get('p1') });
    $('#pbtn').disabled = false;
    if (error) return ($('#perr').textContent = error.message);
    toast('Password saved', 'ok');
    location.hash = '#/dashboard';
    boot();
  };
}

async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return renderLogin(LINK_ERROR ? 'That email link has expired or was already used. Ask for a new one below.' : '');
  S.user = session.user;
  try {
    if (!(await secondStep())) return;
    S.admin = await q(sb.from('admin_users').select('email,first_name,is_active,admin_roles(role_name)').eq('auth_user_id', S.user.id).maybeSingle());
    if (!S.admin?.is_active) throw new Error('not_admin');
    S.dash = await q(sb.rpc('admin_dashboard'));
  } catch (e) {
    await sb.auth.signOut();
    return renderLogin(String(e.message).includes('not_admin') ? 'This account is not a JURTO admin.' : e.message);
  }
  const vt = await q(sb.from('vehicle_types').select('*'));
  S.vtypes = Object.fromEntries(vt.map((v) => [v.id, v.type_name]));
  S.vtypeRows = vt;
  await Promise.all([sosCount(), loadTestIds()]);
  renderShell();
  startLive();
  route();
}

/* ---------------- icons (line style) ---------------- */
const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  live: '<path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/>',
  orders: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  drivers: '<path d="M1 5h13v11H1zM14 9h4l3 3.5V16h-7z"/><circle cx="5.5" cy="18" r="2"/><circle cx="17.5" cy="18" r="2"/>',
  customers: '<circle cx="9" cy="8" r="4"/><path d="M1.5 21a7.5 7.5 0 0 1 15 0"/><path d="M16 4.2a4 4 0 0 1 0 7.6M22.5 21a7.5 7.5 0 0 0-4.5-6.9"/>',
  fleets: '<rect x="4" y="2" width="16" height="20" rx="1.5"/><path d="M9 22v-4h6v4M8 6h2M14 6h2M8 10h2M14 10h2M8 14h2M14 14h2"/>',
  payouts: '<rect x="2" y="6" width="20" height="14" rx="2"/><path d="M2 10h20M16 15h2M6 6V4h12v2"/>',
  pricing: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 19h8"/>',
  promos: '<path d="M3 7h18v3.5a2 2 0 0 0 0 4V18H3v-3.5a2 2 0 0 0 0-4z"/><path d="M14 7v11" stroke-dasharray="2 2.5"/>',
  support: '<path d="M3 15v-3a9 9 0 0 1 18 0v3"/><rect x="2" y="14" width="5" height="7" rx="2"/><rect x="17" y="14" width="5" height="7" rx="2"/>',
  settings: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  fit: '<path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/><circle cx="12" cy="12" r="2.5"/>',
  full: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  sos: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  reports: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  phone: '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
  demand: '<circle cx="9" cy="10" r="6"/><circle cx="18" cy="17" r="3.5"/><circle cx="9" cy="10" r="1.5"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  down: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  rupee: '<path d="M6 3h12M6 8h12M6 13l8.5 8M6 13h3a5 5 0 0 0 0-10"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>',
  xc: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h6"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  bank: '<path d="M3 21h18M5 21V10M19 21V10M9 21V10M15 21V10M2 10l10-7 10 7z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
};
// Light (white) or dark workspace, remembered on this device
const theme = () => document.documentElement.dataset.theme || 'light';
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('jurto_theme', t); } catch (_) {}
}
try { setTheme(localStorage.getItem('jurto_theme') || 'light'); } catch (_) {}
const ico = (n, size = 18) => `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;

/* ---------------- shell & routing ---------------- */
const NAV = [
  ['dashboard', 'dashboard', 'Dashboard'],
  ['live', 'live', 'Live dispatch'],
  ['orders', 'orders', 'Orders'],
  ['inbox', 'chat', 'WhatsApp'],
  ['reports', 'reports', 'Reports'],
  ['demand', 'demand', 'Demand map'],
  ['-', 'People'],
  ['drivers', 'drivers', 'Drivers', 'drivers_to_verify'],
  ['customers', 'customers', 'Customers'],
  ['fleets', 'fleets', 'Fleet owners', 'fleets_to_verify'],
  ['-', 'Money'],
  ['payouts', 'payouts', 'Payouts & dues', 'payouts_pending'],
  ['pricing', 'pricing', 'Pricing'],
  ['promos', 'promos', 'Promo codes'],
  ['-', 'System'],
  ['sos', 'sos', 'SOS alerts', 'sos_open'],
  ['support', 'support', 'Support', 'tickets_open'],
  ['log', 'file', 'Activity log'],
  ['health', 'activity', 'System health'],
  ['settings', 'settings', 'Settings'],
];
const TITLES = Object.fromEntries(NAV.filter((n) => n[0] !== '-').map((n) => [n[0], n[2]]));

function renderShell() {
  const qd = S.dash?.queue || {};
  $('#app').innerHTML = `
  <div class="shell">
    <nav class="side" id="side">
      <div class="brand"><div class="logo"><img src="logo.png" alt="" width="38" height="38"></div><div><b>JURTO</b><small>Admin</small></div></div>
      ${NAV.map((n) => n[0] === '-' ? `<div class="sep">${n[1]}</div>` : `<a class="nav" href="#/${n[0]}" data-r="${n[0]}">${ico(n[1])}<span>${n[2]}</span>${n[3] && qd[n[3]] ? `<span class="count">${qd[n[3]]}</span>` : ''}</a>`).join('')}
      <div class="me"><span class="avatar sm">${esc(initial(S.admin))}</span><div><b>${esc(S.admin.first_name || S.admin.email)}</b><small>${esc((S.admin.admin_roles?.role_name || 'admin').replace('_', ' '))}</small></div><a href="#" id="logout" class="icon-btn" title="Sign out">${ico('logout', 16)}</a></div>
    </nav>
    <div class="main">
      <header class="top">
        <button class="icon-btn menu-btn" id="menu" aria-label="Menu">${ico('menu')}</button>
        <div class="ttl"><h2 id="ptitle"></h2><div class="sub" id="psub"></div></div>
        <div class="grow"></div>
        <div class="gs"><label class="gsearch">${ico('search', 16)}<input id="gq" placeholder="Order, customer, driver or vehicle" aria-label="Search everything" autocomplete="off"><kbd>${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd></label><div class="gres" id="gres" hidden></div></div>
        <span class="live off" id="live"><span class="dot"></span>Connecting</span>
        <a class="icon-btn bell" href="#/dashboard" title="Needs attention">${ico('bell')}${S.dash ? (() => { const n = Object.values(S.dash.queue || {}).reduce((a, b) => a + num(b), 0); return n ? `<span class="badge">${n}</span>` : ''; })() : ''}</a>
        <button class="icon-btn theme-btn" id="theme" title="Light / dark">${ico(theme() === 'light' ? 'moon' : 'sun')}</button>
        <span class="clock" id="clock"></span>
      </header>
      <main class="page" id="page"></main>
    </div>
  </div>`;
  $('#logout').onclick = async (e) => { e.preventDefault(); await sb.auth.signOut(); renderLogin(); };
  $('#menu').onclick = () => $('#side').classList.toggle('open');
  $('#theme').onclick = () => {
    setTheme(theme() === 'light' ? 'dark' : 'light');
    S.maps.forEach(setBase);
    if ($('#ldstyle')) $('#ldstyle').innerHTML = styleBtns();
    $('#theme').innerHTML = ico(theme() === 'light' ? 'moon' : 'sun');
    if (['dashboard'].includes(S.route)) PAGES.dashboard($('#page'), true).catch(() => {});
  };
  wireGlobalSearch();
  const tick = () => { const c = $('#clock'); if (c) c.textContent = new Date().toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }); };
  tick();
  clearInterval(S.clockT);
  S.clockT = setInterval(tick, 1000);
}

function route() {
  const r = (location.hash.replace(/^#\/?/, '').split('?')[0]) || 'dashboard';
  S.route = PAGES[r] ? r : 'dashboard';
  for (const fn of S.cleanup.splice(0)) try { fn(); } catch (_) {}
  for (const m of S.maps.splice(0)) try { m.remove(); } catch (_) {}
  $$('.nav').forEach((a) => a.classList.toggle('on', a.dataset.r === S.route));
  $('#side')?.classList.remove('open');
  $('#ptitle').textContent = TITLES[S.route];
  for (const c of S.charts.splice(0)) try { c.destroy(); } catch (_) {}
  $('#psub').textContent = '';
  closeDrawer();
  PAGES[S.route]($('#page')).catch(fail);
}
window.addEventListener('hashchange', () => S.user && $('#page') && route());

/* ---------------- realtime ---------------- */
const refreshSoon = debounce(() => {
  if (['dashboard', 'live', 'orders'].includes(S.route)) PAGES[S.route]($('#page'), true).catch(() => {});
}, 1200);
function startLive() {
  stopLive();
  S.channel = sb.channel('ops-console')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, (p) => {
      if (p.eventType === 'INSERT') toast(`New order <b>#${shortId(p.new.id)}</b> · ${rupees(p.new.estimated_fare)}`, 'hot');
      if (p.eventType === 'UPDATE' && p.old?.status !== p.new.status && p.new.status === 'cancelled') toast(`Order <b>#${shortId(p.new.id)}</b> cancelled`, 'bad');
      refreshSoon();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'driver_locations' }, (p) => { if (S.route === 'live' || S.route === 'dashboard') moveDriver(p.new); })
    .subscribe((st) => {
      S.live = st === 'SUBSCRIBED';
      const el = $('#live');
      if (el) { el.classList.toggle('off', !S.live); el.lastChild.textContent = S.live ? 'Live' : 'Reconnecting'; }
    });
  // polling fallback, in case realtime is blocked on the network
  S.poll = setInterval(refreshSoon, 30000);
  startSosLive();
}
function stopLive() {
  if (S.channel) sb.removeChannel(S.channel);
  if (S.sosChannel) sb.removeChannel(S.sosChannel);
  S.channel = null;
  S.sosChannel = null;
  clearInterval(S.poll);
}

/* ---------------- SOS (rides) ---------------- */
// Open SOS alerts for the menu badge. null when the rides migration is not applied yet (no sos_events table).
async function sosCount() {
  const { count, error } = await sb.from('sos_events').select('id', { count: 'exact', head: true }).is('resolved_at', null);
  S.sosReady = !error;
  if (S.dash) S.dash.queue = { ...(S.dash.queue || {}), sos_open: error ? 0 : count || 0 };
}
function sosBeep() {
  try {
    const a = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.35, 0.7].forEach((t) => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; o.connect(g); g.connect(a.destination); g.gain.setValueAtTime(0.25, a.currentTime + t); o.start(a.currentTime + t); o.stop(a.currentTime + t + 0.22); });
  } catch (_) {}
}
// the SOS count next to the menu item, updated in place (the page itself is not re-drawn)
function sosBadge() {
  const a = $('.nav[data-r="sos"]');
  if (!a) return;
  const n = S.dash?.queue?.sos_open || 0;
  let c = $('.count', a);
  if (!n) return c && c.remove();
  if (!c) { c = document.createElement('span'); c.className = 'count'; a.append(c); }
  c.textContent = n;
}
function startSosLive() {
  if (!S.sosReady) return;
  if (window.Notification && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  S.sosChannel = sb.channel('ops-sos')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'sos_events' }, async (p) => {
      sosBeep();
      toast(`🚨 <b>SOS</b> from the ${p.new.role === 'driver' ? 'driver' : 'rider'} · trip <b>#${shortId(p.new.order_id)}</b> · <a href="#/sos">open</a>`, 'bad');
      if (window.Notification && Notification.permission === 'granted') new Notification('JURTO SOS', { body: `From the ${p.new.role} · trip #${shortId(p.new.order_id)}` });
      await sosCount();
      sosBadge();
      if (S.route === 'sos') PAGES.sos($('#page')).catch(fail);
    })
    .subscribe();
}

/* ---------------- map ---------------- */
// Google Maps (website key, locked to this site) drawn inside Leaflet through GoogleMutant, so the vehicles,
// pins and route lines stay the same. If Google refuses the key, the maps fall back to OpenStreetMap.
const GMAP_LIGHT = [
  { elementType: 'geometry', stylers: [{ color: '#F1F4F9' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#4A5A8C' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'administrative', elementType: 'geometry', stylers: [{ color: '#BECBF0' }] },
  { featureType: 'administrative.land_parcel', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ visibility: 'on' }, { color: '#D3EEDB' }] },
  { featureType: 'road', elementType: 'geometry.fill', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#DFE5F0' }] },
  { featureType: 'road.arterial', elementType: 'geometry.stroke', stylers: [{ color: '#CFD8E8' }] },
  { featureType: 'road.highway', elementType: 'geometry.fill', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#B9C6DD' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#B9DCF7' }] },
];
const GMAP_DARK = [
  { elementType: 'geometry', stylers: [{ color: '#171C46' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#B9C3F2' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0E1233' }] },
  { featureType: 'administrative', elementType: 'geometry', stylers: [{ color: '#3C4690' }] },
  { featureType: 'administrative.land_parcel', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#2C357A' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#A0ACE6' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#5561C4' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0B2350' }] },
];
window.jurtoNoGoogle = () => {
  if (S.noGoogle) return;
  S.noGoogle = true;
  if (S.user && $('#page')) { toast('Google Maps is unavailable right now, showing OpenStreetMap'); route(); }
};
const googleOk = () => !(S.noGoogle || window.gmFailed || !L.gridLayer.googleMutant);
// Light, dark or satellite. Until one is picked, the map follows the console theme.
function mapStyle() {
  let p = '';
  try { p = localStorage.getItem('jurto_map_style') || ''; } catch (_) {}
  return ['light', 'dark'].includes(p) || (p === 'satellite' && googleOk()) ? p : theme();
}
function setBase(m) {
  const k = mapStyle();
  if (m._style === k) return;
  m._bases ||= {};
  if (m._style) m.removeLayer(m._bases[m._style]);
  m._style = k;
  m._bases[k] ||= googleOk()
    ? L.gridLayer.googleMutant({ type: k === 'satellite' ? 'hybrid' : 'roadmap', styles: k === 'light' ? GMAP_LIGHT : k === 'dark' ? GMAP_DARK : undefined, maxZoom: 21 })
    : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: k === 'dark' ? 'dark-tiles' : 'light-tiles', attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' });
  m._bases[k].addTo(m);
  m.getContainer().dataset.map = k;
}
function makeMap(el, zoom = 11) {
  const m = L.map(el, { zoomControl: false, attributionControl: true }).setView(CHENNAI, zoom);
  m.attributionControl.setPrefix(false);
  L.control.zoom({ position: 'bottomright' }).addTo(m);
  setBase(m);
  const far = () => { el.classList.toggle('far', m.getZoom() < 12); el.classList.toggle('dots', m.getZoom() < 10); };
  m.on('zoomend', far);
  far();
  const ro = window.ResizeObserver && new ResizeObserver(() => m.invalidateSize());
  if (ro) { ro.observe(el); m.on('unload', () => ro.disconnect()); }
  S.maps.push(m);
  return m;
}

// Vehicles are pictures of the JURTO 3D models (veh/*.webp): 24 directions across, and one row each for
// free (green), on a trip (blue) and offline (grey).
const HEAD0 = 115; // the way a vehicle faces until it has moved
const VDIRS = 24, VROW = { free: 0, trip: 1, off: 2 };
const vehBg = (kind, st, deg) => {
  const i = ((Math.round((deg || 0) / 360 * VDIRS) % VDIRS) + VDIRS) % VDIRS;
  return `background-image:url(veh/${kind}.webp);background-position:${(i / (VDIRS - 1) * 100).toFixed(3)}% ${VROW[st] * 50}%`;
};
const vehPic = (kind, st) => `<i class="v3" style="${vehBg(kind, st, HEAD0)}"></i>`;
function vehKind(type) {
  const t = String(type || '').toLowerCase();
  return /bike|2-?wheel/.test(t) ? 'bike' : /auto|3-?wheel/.test(t) ? 'auto' : /407/.test(t) ? 'big' : /pickup/.test(t) ? 'pickup' : 'ace';
}
const mainVehicle = (d) => (d?.vehicles || []).find((v) => v.is_active) || (d?.vehicles || [])[0];
const vehIcon = (kind, st, deg, weak, who) => L.divIcon({ className: '', iconSize: [84, 84], iconAnchor: [42, 42], html: `<div class="mk ${st}${weak ? ' weak' : ''}"><i class="ring"></i><i class="ring"></i><i class="ring"></i><i class="halo"></i><i class="dot"></i><i class="v3 veh" data-k="${kind}" data-s="${st}" style="${vehBg(kind, st, deg)}"></i><span class="tag">${esc(who)}</span></div>` });
// green = pickup, red = drop
const stopIcon = (kind, tag = '') => L.divIcon({ className: '', iconSize: [26, 34], iconAnchor: [13, 33], html: `<div class="stop ${kind}">${tag ? `<b>${esc(tag)}</b>` : ''}<svg viewBox="0 0 26 34" width="26" height="34"><path d="M13 33C13 33 24.500 20.800 24.500 12.500a11.500 11.500 0 1 0-23 0C1.500 20.800 13 33 13 33z" fill="currentColor" stroke="#fff" stroke-width="1.500"/>${kind === 'pick' ? '<circle cx="13" cy="12.500" r="4.200" fill="#fff"/>' : '<rect x="9" y="8.500" width="8" height="8" rx="1.300" fill="#fff"/>'}</svg></div>` });

const SEEN_DAYS = 7;
// drivers = everyone who is online and has been seen in the last 7 days; `stale` when the position is older than
// 15 minutes. rest = the others seen in the last 7 days. nowhere = online but never sent a location.
async function liveData() {
  const since = new Date(Date.now() - SEEN_DAYS * 864e5).toISOString();
  const [locs, active, on] = await Promise.all([
    q(sb.from('driver_locations').select('driver_id,latitude,longitude,is_online,recorded_at,drivers(first_name,last_name,phone,is_online,rating,vehicles(registration_number,vehicle_type_id,is_active))').gte('recorded_at', since).order('recorded_at', { ascending: false }).limit(3000)),
    q(sb.from('orders').select('id,status,created_at,accepted_at,arrived_at,started_at,pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,pickup_address,dropoff_address,estimated_fare,payment_method,vehicle_type_id,driver_id,driver_name,customers(first_name,last_name,phone)').in('status', ['pending', 'accepted', 'in_transit']).order('created_at', { ascending: false }).limit(200)),
    q(sb.from('drivers').select('id,first_name,last_name,phone').eq('is_online', true).eq('is_active', true).limit(1000)),
  ]);
  const seen = new Set();
  const drivers = [], rest = [];
  for (const l of locs) {
    if (seen.has(l.driver_id) || l.latitude == null) continue;
    seen.add(l.driver_id);
    l.stale = Date.now() - new Date(l.recorded_at) > 15 * 60000;
    (l.drivers?.is_online && (l.is_online || !l.stale) ? drivers : rest).push(l);
  }
  const busy = new Set(active.filter((o) => o.driver_id).map((o) => o.driver_id));
  return { drivers, rest, active, busy, nowhere: on.filter((d) => !seen.has(d.id)) };
}

// Driver trails are built from the positions seen while the console is open (the app keeps one row per
// driver and updates it), so a trail grows as a driver moves.
S.trails = new Map();
S.heads = new Map();
// Direction of travel in degrees, from the last two positions at least 8 m apart (GPS jitter is ignored).
function bearing(a, b) {
  const r = Math.PI / 180, dl = (b[1] - a[1]) * r;
  return (Math.atan2(Math.sin(dl) * Math.cos(b[0] * r), Math.cos(a[0] * r) * Math.sin(b[0] * r) - Math.sin(a[0] * r) * Math.cos(b[0] * r) * Math.cos(dl)) / r + 360) % 360;
}
function trailPush(id, p) {
  const t = S.trails.get(id) || [];
  const last = t[t.length - 1];
  if (!last || L.latLng(last).distanceTo(p) > 8) {
    if (last) {
      const h = S.heads.get(id) ?? HEAD0;
      S.heads.set(id, h + ((bearing(last, p) - h) % 360 + 540) % 360 - 180); // turn the short way round
    }
    t.push(p);
  }
  if (t.length > 60) t.shift();
  S.trails.set(id, t);
  return t;
}
// Turn a vehicle to its direction of travel, a few steps at a time.
function turn(mk, id) {
  const v = mk.getElement()?.querySelector('.veh'), to = S.heads.get(id) ?? HEAD0;
  if (!v) return;
  clearInterval(mk._turn);
  let at = mk._deg ?? to;
  const show = () => { mk._deg = at; v.style.cssText = vehBg(v.dataset.k, v.dataset.s, at); };
  if (Math.abs(to - at) < 8) { at = to; return show(); }
  mk._turn = setInterval(() => { at += Math.sign(to - at) * Math.min(15, Math.abs(to - at)); show(); if (at === to) clearInterval(mk._turn); }, 45);
}
// The app reports every few seconds, so each glide lasts about as long as the last gap: the vehicle keeps
// moving instead of jumping and stopping.
function glide(mk, to) {
  const from = mk.getLatLng();
  if (Math.abs(from.lat - to[0]) + Math.abs(from.lng - to[1]) < 1e-7) return;
  cancelAnimationFrame(mk._anim);
  const t0 = performance.now(), ms = Math.min(7000, Math.max(900, t0 - (mk._last || t0 - 1500)) * 1.05);
  mk._last = t0;
  const step = (now) => {
    const k = Math.min(1, (now - t0) / ms), at = [from.lat + (to[0] - from.lat) * k, from.lng + (to[1] - from.lng) * k];
    mk.setLatLng(at);
    if (k < 1) mk._anim = requestAnimationFrame(step);
  };
  mk._anim = requestAnimationFrame(step);
}
function moveDriver(r) {
  if (!r?.driver_id || r.latitude == null) return;
  const p = [num(r.latitude), num(r.longitude)];
  // the live page also knows drivers hidden by the current filter
  const row = S.route === 'live' && [...(S.ld.data?.drivers || []), ...(S.ld.data?.rest || [])].find((l) => l.driver_id === r.driver_id);
  let known = !!row, change = r.is_online === false;
  if (row) {
    if (!!row.is_online !== !!r.is_online || S.ld.data.rest.includes(row) && r.is_online) change = true;
    Object.assign(row, { latitude: r.latitude, longitude: r.longitude, recorded_at: r.recorded_at });
    liveSoon();
  }
  for (const m of S.maps) {
    const d = m._drv?.get(r.driver_id);
    if (!d) continue;
    known = true;
    if (r.is_online === false) continue;
    d.tr.setLatLngs(trailPush(r.driver_id, p));
    turn(d.mk, r.driver_id);
    glide(d.mk, p);
    if (m === S.lmap && S.ld.follow && S.ld.sel?.id === r.driver_id) m.panTo(p, { duration: 1.2 });
  }
  if (!known || change) refreshSoon();
}

// A gentle curve between two points: it shows where a vehicle is headed, it is not the road route.
function arc(a, b) {
  const p = L.latLng(a), z = L.latLng(b), dy = z.lat - p.lat, dx = z.lng - p.lng, out = [];
  const c = [p.lat + dy / 2 + Math.abs(dx) * .16, p.lng + dx / 2 + dy * .1];
  for (let i = 0; i <= 28; i++) { const t = i / 28, u = 1 - t; out.push([u * u * p.lat + 2 * u * t * c[0] + t * t * z.lat, u * u * p.lng + 2 * u * t * c[1] + t * t * z.lng]); }
  return out;
}
const LINE = { free: '#059669', trip: '#4F46E5', off: '#8795C9', wait: '#F59E0B' };
// A driver whose phone has not reported for 3 minutes (the app reports every minute) has lost signal.
const weakSignal = (l) => Date.now() - new Date(l.recorded_at) > 3 * 60000;
const waitMin = (o) => Math.max(0, Math.floor((Date.now() - new Date(o.created_at)) / 60000));
// A partner coming online lands on the map with a burst of rings. On first load they land one after another.
function arrive(mk, wait) {
  const el = mk.getElement()?.firstElementChild;
  if (!el) return;
  el.classList.add('hid');
  setTimeout(() => { el.classList.remove('hid'); el.classList.add('arrive'); setTimeout(() => el.classList.remove('arrive'), 2200); }, wait);
}
// opt: rows = drivers to show (default: online), sel = { kind, id } drawn on top, onDriver / onOrder = clicks
function paintMap(m, { drivers, active, busy }, layer, opt = {}) {
  if (layer) layer.clearLayers(); else layer = L.layerGroup().addTo(m);
  const rows = opt.rows || drivers, sel = opt.sel;
  const pts = [], legs = new Map();
  for (const o of active) {
    if (o.pickup_lat == null) continue;
    const p = [num(o.pickup_lat), num(o.pickup_lng)], d = o.dropoff_lat != null && [num(o.dropoff_lat), num(o.dropoff_lng)];
    const on = sel && (sel.id === o.id || sel.id === o.driver_id), wait = o.status === 'pending';
    const click = () => (opt.onOrder || openOrder)(o.id), z = on ? 400 : 0;
    pts.push(p);
    if (o.status !== 'in_transit' || on) L.marker(p, { icon: stopIcon('pick', wait ? waitMin(o) + ' min' : ''), zIndexOffset: z, title: 'Pickup #' + shortId(o.id) }).on('click', click).addTo(layer);
    if (!d) continue;
    pts.push(d);
    if (!wait || on) L.marker(d, { icon: stopIcon('drop'), zIndexOffset: z, title: 'Drop #' + shortId(o.id) }).on('click', click).addTo(layer);
    if (!wait || on) L.polyline(arc(p, d), { color: wait ? LINE.wait : LINE.trip, weight: on ? 4 : 2, opacity: on ? .5 : .25, dashArray: '2 8', lineCap: 'round', interactive: false }).addTo(layer);
    if (o.driver_id) legs.set(o.driver_id, { to: o.status === 'in_transit' ? d : p, on });
  }
  if (!m._drv) { m._drv = new Map(); m._dl = L.layerGroup().addTo(m); }
  const first = !m._drv.size;
  let n = 0;
  const keep = new Set(), online = new Set(drivers.map((l) => l.driver_id));
  for (const l of rows) {
    const id = l.driver_id, p = [num(l.latitude), num(l.longitude)];
    pts.push(p);
    keep.add(id);
    const st = busy.has(id) ? 'trip' : online.has(id) ? 'free' : 'off';
    const weak = st !== 'off' && weakSignal(l), on = sel?.id === id;
    const kind = vehKind(S.vtypes[mainVehicle(l.drivers)?.vehicle_type_id]);
    const trail = trailPush(id, p), key = [kind, st, weak].join();
    let dv = m._drv.get(id);
    if (!dv) {
      const tr = L.polyline(trail, { weight: 4, opacity: .35, lineCap: 'round', interactive: false }).addTo(m._dl);
      const mk = L.marker(p, { icon: vehIcon(kind, st, S.heads.get(id) ?? HEAD0, weak, l.drivers?.first_name || 'Partner'), zIndexOffset: 500, alt: name(l.drivers) }).on('click', () => (opt.onDriver || openDriver)(id)).addTo(m._dl);
      mk.on('move', () => { if (dv.leg) { const a = arc(mk.getLatLng(), dv.to); dv.leg.setLatLngs(a); dv.flow.setLatLngs(a); } });
      dv = { mk, tr, key };
      m._drv.set(id, dv);
      if (st !== 'off') arrive(mk, first ? 250 + 260 * n++ : 0);
    } else {
      if (dv.key !== key) { dv.mk.setIcon(vehIcon(kind, st, S.heads.get(id) ?? HEAD0, weak, l.drivers?.first_name || 'Partner')); if (st === 'free' && dv.st === 'off') arrive(dv.mk, 0); }
      turn(dv.mk, id);
      glide(dv.mk, p);
      dv.tr.setLatLngs(trail);
    }
    dv.key = key;
    dv.st = st;
    dv.tr.setStyle({ color: LINE[st] });
    dv.mk.setZIndexOffset(on ? 900 : 500);
    dv.mk.getElement()?.firstElementChild?.classList.toggle('on', !!on);
    // driver to the next stop
    const leg = legs.get(id);
    dv.to = leg?.to;
    const curve = leg && arc(dv.mk.getLatLng(), leg.to);
    dv.leg = leg ? L.polyline(curve, { color: LINE.trip, weight: leg.on ? 6 : 4, opacity: leg.on ? .95 : .6, lineCap: 'round', interactive: false }).addTo(layer) : null;
    dv.flow = leg ? L.polyline(curve, { className: 'flow', color: '#fff', weight: 2, opacity: .9, dashArray: '6 14', lineCap: 'round', interactive: false }).addTo(layer) : null;
  }
  for (const [id, dv] of m._drv) if (!keep.has(id)) { cancelAnimationFrame(dv.mk._anim); m._dl.removeLayer(dv.mk); m._dl.removeLayer(dv.tr); m._drv.delete(id); }
  return { layer, pts };
}

/* ================= PAGES ================= */
/* ---------------- shared: paging, CSV, dates, search ---------------- */
// The database returns at most 1000 rows per call, so read page by page. `make` builds a fresh query each time.
async function all(make, max = 20000) {
  const out = [];
  for (let i = 0; i < max; i += 1000) {
    const rows = await q(make().range(i, i + 999));
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
const DAY = 864e5;
const istDay = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const istStart = (day) => new Date(day + 'T00:00:00+05:30').toISOString();
const daysAgo = (n) => istStart(istDay(Date.now() - n * DAY));
function saveCsv(file, head, rows) {
  // a cell that starts like a formula is made plain text, so a customer's name can never run in Excel
  const cell = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const blob = new Blob(['\ufeff' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `jurto-${file}-${istDay(Date.now())}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(`Downloaded ${rows.length} rows`, 'ok');
}
const REASON = { no_driver_found: 'No driver found', payment_not_completed: 'Payment not completed', admin: 'Cancelled by JURTO', customer_request: 'Customer asked JURTO', fraud: 'Suspected fraud' };
const reason = (o) => REASON[o.cancellation_reason] || o.cancellation_reason || 'No reason given';
const tel = (p) => '+91' + String(p || '').replace(/\D/g, '').slice(-10);
const canCall = (p) => /^\+?\d{10,13}$/.test(String(p || '')); // a deleted account keeps a made-up value here
const waLink = (p) => 'https://wa.me/' + tel(p).slice(1);
const tally = (rows, key) => { const m = new Map(); for (const x of rows) { const k = key(x); m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
const bars = (list, color, cls = '') => { const mx = Math.max(1, ...list.map((x) => x[1])); return `<div class="rows ${cls}">${list.map(([l, n]) => `<div class="rr"><span title="${esc(l)}">${esc(l)}</span><div class="tr"><div style="width:${(n / mx) * 100}%;background:${color}"></div></div><b>${n}</b></div>`).join('')}</div>`; };
// booked > driver found > delivered. A booking still running is not counted as lost.
function flow(rows) {
  const n = rows.length, got = rows.filter((o) => o.accepted_at || ['accepted', 'in_transit', 'completed'].includes(o.status)).length, done = rows.filter((o) => o.status === 'completed').length;
  return `<div class="flow">${[['Booked', n, 'var(--g-azure)'], ['Driver found', got, 'var(--g-violet)'], ['Delivered', done, 'var(--g-emerald)']].map(([l, v, c]) => `<div class="fr"><span>${l}</span><div class="tr"><div style="width:${n ? (v / n) * 100 : 0}%;background:${c}"></div></div><span><b>${v}</b> <span class="muted small">${n ? Math.round((v / n) * 100) : 0}%</span></span></div>`).join('')}</div>`;
}
const clean = (t) => t.replace(/[,()"'\\*%:]/g, ' ').replace(/\s+/g, ' ').trim();
// filter text for an order search over the whole database: order number, address, driver, vehicle, or the customer
async function orderFilter(text) {
  const t = clean(text), digits = t.replace(/\D/g, '');
  if (!t) return '';
  const who = await q(sb.from('customers').select('id').or([`first_name.ilike.*${t}*`, `last_name.ilike.*${t}*`, ...(digits.length >= 4 ? [`phone.ilike.*${digits.slice(-10)}*`] : [])].join(',')).limit(50));
  const f = ['pickup_address', 'dropoff_address', 'driver_name', 'vehicle_number'].map((c) => `${c}.ilike.*${t}*`);
  if (who.length) f.push(`customer_id.in.(${who.map((c) => c.id).join(',')})`);
  const hex = t.replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{8}$/.test(hex)) f.push(`and(id.gte.${hex}-0000-0000-0000-000000000000,id.lte.${hex}-ffff-ffff-ffff-ffffffffffff)`);
  return f.join(',');
}
function wireGlobalSearch() {
  const inp = $('#gq'), box = $('#gres');
  let turn = 0;
  const hide = () => { box.hidden = true; };
  const run = debounce(async () => {
    const t = clean(inp.value), mine = ++turn;
    if (t.length < 2) return hide();
    try {
      const digits = t.replace(/\D/g, ''), ph = digits.length >= 4 ? [`phone.ilike.*${digits.slice(-10)}*`] : [];
      const names = [`first_name.ilike.*${t}*`, `last_name.ilike.*${t}*`, ...ph].join(',');
      const [cs, ds, vs, of] = await Promise.all([
        q(sb.from('customers').select('id,first_name,last_name,phone').or(names).limit(5)),
        q(sb.from('drivers').select('id,first_name,last_name,phone').or(names).limit(5)),
        q(sb.from('vehicles').select('registration_number,drivers(id,first_name,last_name,phone)').ilike('registration_number', `%${t.replace(/\s/g, '')}%`).limit(5)),
        orderFilter(t),
      ]);
      const os = await q(sb.from('orders').select('id,status,created_at,pickup_address,dropoff_address').or(of).order('created_at', { ascending: false }).limit(6));
      if (mine !== turn) return;
      const drivers = [...ds, ...vs.filter((v) => v.drivers && !ds.some((d) => d.id === v.drivers.id)).map((v) => ({ ...v.drivers, reg: v.registration_number }))];
      const group = (h, list, f) => (list.length ? `<h5>${h}</h5>${list.map(f).join('')}` : '');
      const person = (k) => (p) => `<button data-k="${k}" data-id="${p.id}"><span class="avatar sm">${esc(initial(p))}</span><div><b>${esc(name(p))}</b><small>${esc([p.phone, p.reg?.toUpperCase()].filter(Boolean).join(' · '))}</small></div></button>`;
      box.innerHTML = group('Orders', os, (o) => `<button data-k="o" data-id="${o.id}"><div><b>#${shortId(o.id)} <span class="muted small">${fmtDate(o.created_at)}</span></b><small>${esc(o.pickup_address)} to ${esc(o.dropoff_address)}</small></div>${chip(o.status)}</button>`)
        + group('Customers', cs, person('c')) + group('Drivers', drivers, person('d')) || '<div class="empty small">Nothing found. Try a phone number or an area name.</div>';
      box.hidden = false;
    } catch (e) { fail(e); }
  }, 250);
  inp.oninput = run;
  inp.onfocus = () => { if (inp.value) run(); };
  inp.onkeydown = (e) => {
    if (e.key === 'Escape') { hide(); inp.blur(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); $('button', box)?.focus(); }
    if (e.key === 'Enter' && inp.value.trim()) { S.ordersQ = inp.value.trim(); S.ordersTab = 'all'; S.ordersDays = ''; S.ordersVt = ''; hide(); if (S.route === 'orders') route(); else location.hash = '#/orders'; }
  };
  box.onkeydown = (e) => {
    const b = $$('button', box), i = b.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); b[Math.min(i + 1, b.length - 1)]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); (i > 0 ? b[i - 1] : inp).focus(); }
    if (e.key === 'Escape') { hide(); inp.focus(); }
  };
  box.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; hide(); ({ o: openOrder, c: openCustomer, d: openDriver })[b.dataset.k](b.dataset.id); };
}
document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && $('#gq')) { e.preventDefault(); $('#gq').focus(); $('#gq').select(); } });
document.addEventListener('click', (e) => { if (!e.target.closest('.gs')) { const b = $('#gres'); if (b) b.hidden = true; } });

const PAGES = { ...PRO };
// shared page pieces: a row of summary cards, a search box with an icon, and an empty state
const stats = (items) => `<div class="grid stats">${items.map(([i, tone, lbl, val, sub]) => `<div class="card stat"><span class="kic ${tone}">${ico(i, 17)}</span><div><div class="lbl">${lbl}</div><div class="val">${val}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div></div>`).join('')}</div>`;
const searchBox = (id, ph, val) => `<label class="sbox">${ico('search', 15)}<input id="${id}" placeholder="${esc(ph)}" value="${esc(val || '')}" autocomplete="off"></label>`;
const empty = (i, text) => `<div class="empty"><span class="eic">${ico(i, 22)}</span><div>${text}</div></div>`;
const weekAgo = () => Date.now() - 7 * 864e5;

/* ---------- dashboard ---------- */
const CH = { blue: '#2563EB', green: '#10B981', cancel: '#FB923C', other: '#38BDF8', grid: 'rgba(99,120,190,.14)', tick: '#6A78A6' };
// a bar that goes from a lighter top to a deeper foot
const fade = (a, b) => (c) => { const ar = c.chart.chartArea; if (!ar) return a; const g = c.chart.ctx.createLinearGradient(0, ar.top, 0, ar.bottom); g.addColorStop(0, a); g.addColorStop(1, b); return g; };
function chart(el, cfg) {
  if (!window.Chart || !el) return null;
  Chart.defaults.color = CH.tick;
  Chart.defaults.font.family = 'Outfit, system-ui, sans-serif';
  Chart.defaults.font.size = 12;
  const c = new Chart(el, cfg);
  S.charts.push(c);
  return c;
}
const tooltip = { backgroundColor: '#1B2559', borderColor: '#3B4A94', borderWidth: 1, titleColor: '#E8EDF7', bodyColor: '#C9D2E5', padding: 10, cornerRadius: 10, displayColors: true, boxPadding: 4 };
PAGES.dashboard = async (el, quiet) => {
  const since = daysAgo(29);
  const [d, recent, monthAll, cars, calls] = await Promise.all([
    q(sb.rpc('admin_dashboard')),
    q(sb.from('orders').select('id,status,created_at,estimated_fare,final_fare,pickup_address,dropoff_address,vehicle_type_id,customers(first_name,last_name,phone)').order('created_at', { ascending: false }).limit(6)),
    all(() => sb.from('orders').select('id,status,created_at,accepted_at,cancellation_reason,estimated_fare,pickup_address,vehicle_type_id,customer_id,customers(first_name,last_name,phone)').gte('created_at', since).order('created_at', { ascending: false }).order('id')),
    all(() => sb.from('vehicles').select('id,vehicle_type_id,drivers!inner(is_active,is_verified,is_online)').eq('is_active', true).order('id')),
    maybe(sb.from('booking_followups').select('order_id,outcome,note').gte('created_at', daysAgo(8))),
  ]);
  const month = realOnly(monthAll), called = new Map((calls || []).map((x) => [x.order_id, x]));
  S.dash = { ...d, queue: { ...(d.queue || {}), sos_open: S.dash?.queue?.sos_open || 0 } };
  const t = d.today || {}, y = d.yesterday || {}, lv = d.live || {}, qd = S.dash.queue;
  const tr = d.trend || d.week || [];
  $('#psub').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
  const yday = (v) => `<span class="delta flat">yesterday ${v}</span>`;
  const kpi = (ic, lbl, val, foot) => `<div class="card kpi"><span class="lbl">${lbl}</span><span class="ki">${ico(ic, 20)}</span><div class="kb"><div><div class="val">${val}</div>${foot}</div></div></div>`;
  // a missed booking = no driver was found, and the same customer has not had a delivery since
  const missed = month.filter((o) => o.cancellation_reason === 'no_driver_found' && new Date(o.created_at) > Date.now() - 7 * DAY
    && !month.some((x) => x.customer_id === o.customer_id && x.created_at > o.created_at && ['accepted', 'in_transit', 'completed'].includes(x.status)))
    .filter((o, i, a) => a.findIndex((x) => x.customer_id === o.customer_id) === i);
  const toCall = missed.filter((o) => !called.has(o.id));
  const todo = [
    ['SOS open', qd.sos_open, '#/sos'], ['Waiting for a driver', lv.pending, '#/live'], ['Missed bookings to call', toCall.length, '#missed'],
    ['Drivers to verify', qd.drivers_to_verify, '#/drivers'], ['Documents to check', qd.docs_pending, '#/drivers'], ['Fleets to verify', qd.fleets_to_verify, '#/fleets'],
    ['Payouts to send', qd.payouts_pending, '#/payouts'], ['Support tickets', qd.tickets_open, '#/support'],
  ].filter((x) => num(x[1]));
  const lost = tally(month.filter((o) => o.status === 'cancelled'), reason).slice(0, 5);
  const types = (S.vtypeRows || []).filter((v) => v.is_active && v.service !== 'ride').sort((a, b) => num(a.base_rate) - num(b.base_rate)).map((v) => {
    const mine = cars.filter((c) => c.vehicle_type_id === v.id && c.drivers.is_active && c.drivers.is_verified);
    return { name: v.type_name, orders: month.filter((o) => o.vehicle_type_id === v.id).length, drivers: mine.length, online: mine.filter((c) => c.drivers.is_online).length };
  });
  const hints = await tips(month, types);
  const orders14 = tr.reduce((a, x) => a + num(x.orders), 0);
  const html = `
  ${todo.length ? `<div class="todo"><b>To do now</b>${todo.map(([l, n, h]) => `<a href="${h}" ${h === '#missed' ? 'data-jump' : ''}><strong>${num(n)}</strong>${l}</a>`).join('')}</div>` : '<div class="todo clear">Nothing is waiting for you right now.</div>'}
  <div class="grid kpis">
    ${kpi('orders', 'Orders today', num(t.orders), yday(num(y.orders)))}
    ${kpi('check', 'Delivered today', num(t.completed), `<span class="delta flat">${t.orders ? Math.round((t.completed / t.orders) * 100) + '% of orders' : 'no orders yet'}</span>`)}
    ${kpi('rupee', 'Delivered fares today', rupees(t.gmv), yday(rupees(y.gmv)))}
    ${kpi('bank', 'JURTO earnings today', rupees(t.commission), yday(rupees(y.commission)))}
    ${kpi('drivers', 'Drivers online', `${num(lv.drivers_online)}<small> of ${num(lv.drivers_total)}</small>`, `<span class="delta flat">${num(lv.on_trip)} on a trip</span>`)}
  </div>
  ${tipsHtml(hints)}
  <div class="grid two" style="margin-top:16px">
    <div class="card"><div class="ch"><div><h3>Orders, last 14 days</h3><div class="cs">${orders14} orders · ${rupees(tr.reduce((a, x) => a + num(x.gmv), 0))} delivered fares</div></div>
      <div class="legend2"><span><i style="background:${CH.green}"></i>Delivered</span><span><i style="background:${CH.cancel}"></i>Cancelled</span><span><i style="background:${CH.other}"></i>Running</span></div></div>
      <div class="chartbox tall"><canvas id="c_trend" role="img" aria-label="Orders per day for the last 14 days"></canvas></div></div>
    <div class="card"><div class="ch"><div><h3>What happens to bookings</h3><div class="cs">Last 30 days</div></div><a class="btn sm" href="#/reports">Full report</a></div>
      ${month.length ? flow(month) : '<div class="empty small">No bookings in the last 30 days</div>'}
      ${lost.length ? `<div class="sub-h">Why orders were cancelled</div>${bars(lost, CH.cancel)}` : ''}</div>
  </div>
  <div class="grid two" style="margin-top:16px">
    <div class="card" id="missed"><div class="ch"><div><h3>Missed bookings</h3><div class="cs">Last 7 days. No driver was found, so call and offer to book again</div></div></div>
      ${missed.length ? `<div class="list">${[...toCall, ...missed.filter((o) => called.has(o.id))].slice(0, 6).map((o) => `<div><div class="grow"><b>${esc(name(o.customers))}</b> <span class="muted small">${ago(o.created_at)}</span><small>${esc(S.vtypes[o.vehicle_type_id] || '')} · ${rupees(o.estimated_fare)} · from ${esc(o.pickup_address)}</small></div>
        ${canCall(o.customers?.phone) ? `<a class="btn sm good" href="tel:${tel(o.customers.phone)}">${ico('phone', 14)} Call</a><a class="btn sm" target="_blank" rel="noopener" href="${waLink(o.customers.phone)}">${ico('chat', 14)} WhatsApp</a>` : ''}${called.has(o.id) ? chip('grey', FOLLOW[called.get(o.id).outcome]) : calls ? `<button class="btn sm" data-call="${o.id}">${ico('check', 14)} Called</button>` : ''}<button class="btn sm ghost" data-o="${o.id}">Open</button></div>`).join('')}</div>` : '<div class="empty small">No missed bookings this week</div>'}</div>
    <div class="card"><div class="ch"><div><h3>Drivers for each vehicle</h3><div class="cs">Bookings in 30 days against verified drivers</div></div></div>
      <div class="gap-row h"><span>Vehicle</span><span>Bookings</span><span>Drivers</span><span></span></div>
      ${types.map((v) => `<div class="gap-row"><span>${esc(v.name)}</span><span>${v.orders}</span><span>${v.drivers}</span><span>${!v.drivers ? chip('pending', 'No drivers') : v.online ? chip('ok', v.online + ' online') : chip('pending', 'All offline')}</span></div>`).join('')}</div>
  </div>
  <div class="grid two" style="margin-top:16px">
    <div class="card"><div class="ch"><div><h3>Live map</h3><div class="cs">Online: ${num(lv.drivers_online)} · Live orders: ${num(lv.pending) + num(lv.on_trip)}</div></div><a class="btn sm" href="#/live">Open dispatch</a></div><div class="mapbox" id="dmap"></div></div>
    <div class="card"><div class="ch"><div><h3>Latest orders</h3></div><a class="btn sm" href="#/orders">All orders</a></div>
      <div class="list">${recent.map((o) => `<div data-o="${o.id}" style="cursor:pointer"><div class="grow"><b>${esc(name(o.customers))}</b> <span class="muted small">${ago(o.created_at)}</span><small>${esc(o.pickup_address)} to ${esc(o.dropoff_address)}</small></div><span class="strong">${rupees(o.final_fare ?? o.estimated_fare)}</span>${chip(o.status)}</div>`).join('') || '<div class="empty small">No orders yet</div>'}</div></div>
  </div>`;
  for (const c of S.charts.splice(0)) try { c.destroy(); } catch (_) {}
  const keepMap = quiet && $('#dmap');
  el.innerHTML = html;
  if (keepMap) $('#dmap').replaceWith(keepMap); // refresh numbers without rebuilding the map
  else { S.dmap = makeMap($('#dmap'), 11); S.dlayer = null; }
  $$('[data-o]', el).forEach((x) => (x.onclick = () => openOrder(x.dataset.o)));
  wireTips(el);
  $$('[data-call]', el).forEach((x) => (x.onclick = async () => (await followUp(x.dataset.call)) && PAGES.dashboard(el, true).catch(fail)));
  $$('[data-jump]', el).forEach((x) => (x.onclick = (e) => { e.preventDefault(); $('#missed').scrollIntoView({ behavior: 'smooth', block: 'center' }); }));
  dayChart($('#c_trend'), tr.map((x) => [x.day, num(x.completed), num(x.cancelled), Math.max(0, num(x.orders) - num(x.completed) - num(x.cancelled))]), quiet);
  const live = await liveData();
  S.dlayer = paintMap(S.dmap, live, S.dlayer).layer;
  setTimeout(() => S.dmap?.invalidateSize(), 50);
};
// days: [[yyyy-mm-dd, delivered, cancelled, open], ...]
function dayChart(el, days, quiet) {
  const set = (label, i, c) => ({ label, data: days.map((x) => x[i]), backgroundColor: c, borderRadius: 4, stack: 'o', maxBarThickness: 28 });
  return chart(el, {
    type: 'bar',
    data: { labels: days.map((x) => new Date(x[0] + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })), datasets: [set('Delivered', 1, fade('#34D399', '#059669')), set('Cancelled', 2, fade('#FDBA74', '#F97316')), set('Running', 3, fade('#7DD3FC', '#0EA5E9'))] },
    options: { animation: quiet ? false : { duration: 500 }, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false }, tooltip },
      scales: { x: { stacked: true, grid: { display: false }, border: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 10 } }, y: { stacked: true, beginAtZero: true, grid: { color: CH.grid }, border: { display: false }, ticks: { precision: 0 } } } },
  });
}

/* ---------- reports ---------- */
S.rep = { days: 30 };
PAGES.reports = async (el) => {
  const today = istDay(Date.now()), R = S.rep;
  const from = R.from || istDay(Date.now() - (R.days - 1) * DAY), to = R.to || today;
  const span = Math.round((new Date(to) - new Date(from)) / DAY) + 1;
  const start = istStart(from), end = new Date(new Date(istStart(to)).getTime() + DAY).toISOString(), prev = new Date(new Date(start).getTime() - span * DAY).toISOString();
  const rows = realOnly(await all(() => sb.from('orders').select('id,status,created_at,accepted_at,completed_at,cancellation_reason,cancelled_by,estimated_fare,final_fare,discount,platform_fee,driver_earning,payment_method,pickup_address,dropoff_address,estimated_distance_km,vehicle_type_id,driver_id,driver_name,customer_id,customers(first_name,last_name,phone)').gte('created_at', prev).lt('created_at', end).order('created_at', { ascending: false }).order('id')));
  const now = rows.filter((o) => new Date(o.created_at) >= new Date(start)), old = rows.filter((o) => new Date(o.created_at) < new Date(start));
  const fare = (o) => num(o.final_fare ?? o.estimated_fare), sum = (l, f) => l.reduce((a, o) => a + f(o), 0);
  const sums = (l) => { const done = l.filter((o) => o.status === 'completed'), w = l.filter((o) => o.accepted_at).map((o) => (new Date(o.accepted_at) - new Date(o.created_at)) / 6e4).sort((a, b) => a - b);
    return { n: l.length, done: done.length, gmv: sum(done, fare), fee: sum(done, (o) => num(o.platform_fee)), nodrv: l.filter((o) => o.cancellation_reason === 'no_driver_found').length, wait: w.length ? w[Math.floor(w.length / 2)] : null }; };
  const a = sums(now), b = sums(old);
  const was = (v) => 'before: ' + v;
  const byDay = new Map(Array.from({ length: Math.min(span, 400) }, (_, i) => { const d = istDay(new Date(start).getTime() + i * DAY + 36e5); return [d, [d, 0, 0, 0]]; }));
  for (const o of now) { const d = byDay.get(istDay(o.created_at)); if (d) d[o.status === 'completed' ? 1 : o.status === 'cancelled' ? 2 : 3]++; }
  const hours = Array(24).fill(0);
  for (const o of now) hours[Number(new Date(o.created_at).toLocaleString('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }))]++;
  const drv = new Map();
  for (const o of now) if (o.driver_id) { const x = drv.get(o.driver_id) || { id: o.driver_id, name: o.driver_name || 'Driver', n: 0, done: 0, earn: 0, fee: 0 }; x.n++; if (o.status === 'completed') { x.done++; x.earn += num(o.driver_earning); x.fee += num(o.platform_fee); } drv.set(o.driver_id, x); }
  const lost = tally(now.filter((o) => o.status === 'cancelled'), reason);
  const veh = tally(now, (o) => S.vtypes[o.vehicle_type_id] || 'Other');
  $('#psub').textContent = `${new Date(from + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} to ${new Date(to + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  const box = (title, sub, body) => `<div class="card"><div class="ch"><div><h3>${title}</h3>${sub ? `<div class="cs">${sub}</div>` : ''}</div></div>${body}</div>`;
  const none = '<div class="empty small">Nothing in these dates</div>';
  el.innerHTML = `
  <div class="toolbar"><div class="tabs">${[[7, '7 days'], [30, '30 days'], [90, '90 days']].map(([n, l]) => `<button class="tab ${!R.from && R.days === n ? 'on' : ''}" data-n="${n}">${l}</button>`).join('')}</div>
    <input class="input" type="date" id="rf" aria-label="From date" value="${from}" max="${today}"><span class="muted">to</span><input class="input" type="date" id="rt" aria-label="To date" value="${to}" max="${today}">
    <div class="grow"></div>${S.testIds?.size ? '<span class="small muted">Test accounts left out</span>' : ''}<button class="btn" id="rcsv">${ico('down', 15)} Download for Excel</button></div>
  <div class="grid kpis">
    ${[['orders', 'Bookings', a.n, was(b.n)], ['check', 'Delivered', `${a.done}<small> ${a.n ? Math.round((a.done / a.n) * 100) : 0}%</small>`, was(b.done)], ['rupee', 'Delivered fares', rupees(a.gmv), was(rupees(b.gmv))], ['bank', 'JURTO earnings', rupees(a.fee), was(rupees(b.fee))], ['drivers', 'No driver found', a.nodrv, was(b.nodrv)]].map(([ic, l, v, f]) => `<div class="card kpi"><span class="lbl">${l}</span><span class="ki">${ico(ic, 20)}</span><div class="kb"><div><div class="val">${v}</div><span class="delta flat">${f}</span></div></div></div>`).join('')}
  </div>
  <div class="grid two" style="margin-top:16px">
    ${box('Orders by day', `“Before” above means the ${span} days before these dates`, '<div class="chartbox tall"><canvas id="r_days" role="img" aria-label="Orders by day"></canvas></div>')}
    ${box('What happens to bookings', a.wait != null ? `A driver usually accepts in ${a.wait < 1 ? 'under 1 minute' : Math.round(a.wait) + ' min'}` : '', now.length ? flow(now) + (lost.length ? `<div class="sub-h">Why orders were cancelled</div>${bars(lost.slice(0, 7), CH.cancel)}` : '') : none)}
  </div>
  <div class="grid two even" style="margin-top:16px">
    ${box('Bookings by vehicle', '', veh.length ? bars(veh, CH.blue, 'cool') : none)}
    ${box('Bookings by hour', 'When customers book, India time', '<div class="chartbox" style="height:200px"><canvas id="r_hours" role="img" aria-label="Bookings by hour"></canvas></div>')}
  </div>
  <div class="card" style="margin-top:16px"><div class="ch"><div><h3>Drivers</h3><div class="cs">Trips and money in these dates</div></div></div>
    ${drv.size ? `<div class="tbl-wrap" style="border:0"><table><thead><tr><th>Driver</th><th class="right">Trips taken</th><th class="right">Delivered</th><th class="right">Driver earned</th><th class="right">JURTO earned</th></tr></thead><tbody>${[...drv.values()].sort((x, z) => z.done - x.done || z.n - x.n).map((x) => `<tr class="row" data-d="${x.id}"><td><b>${esc(x.name)}</b></td><td class="right">${x.n}</td><td class="right">${x.done}</td><td class="right">${rupees(x.earn)}</td><td class="right">${rupees(x.fee)}</td></tr>`).join('')}</tbody></table></div>` : none}</div>`;
  $$('[data-n]', el).forEach((x) => (x.onclick = () => { S.rep = { days: Number(x.dataset.n) }; route(); }));
  for (const id of ['rf', 'rt']) $('#' + id).onchange = () => { const f = $('#rf').value, t2 = $('#rt').value; if (!f || !t2) return; if (f > t2) return toast('The first date must be before the last date', 'bad'); S.rep = { from: f, to: t2 }; route(); };
  $$('tr[data-d]', el).forEach((x) => (x.onclick = () => openDriver(x.dataset.d)));
  $('#rcsv').onclick = () => ordersCsv(now, 'report');
  dayChart($('#r_days'), [...byDay.values()]);
  chart($('#r_hours'), { type: 'bar', data: { labels: hours.map((_, h) => (h % 12 || 12) + (h < 12 ? ' am' : ' pm')), datasets: [{ label: 'Bookings', data: hours, backgroundColor: fade('#818CF8', '#4338CA'), borderRadius: 3, maxBarThickness: 16 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip }, scales: { x: { grid: { display: false }, border: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 12 } }, y: { beginAtZero: true, grid: { color: CH.grid }, border: { display: false }, ticks: { precision: 0 } } } } });
};
const ordersCsv = (rows, file) => saveCsv(file, ['Order', 'Booked', 'Status', 'Customer', 'Phone', 'Pickup', 'Drop', 'Vehicle', 'Km', 'Driver', 'Fare', 'Discount', 'JURTO earnings', 'Driver earning', 'Payment', 'Cancel reason'],
  rows.map((o) => [shortId(o.id), new Date(o.created_at).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' }), STATUS[o.status] || o.status, name(o.customers), o.customers?.phone, o.pickup_address, o.dropoff_address, S.vtypes[o.vehicle_type_id], o.estimated_distance_km, o.driver_name, o.final_fare ?? o.estimated_fare, o.discount, o.platform_fee, o.driver_earning, o.payment_method, o.status === 'cancelled' ? reason(o) : '']));

/* ---------- live dispatch ---------- */
S.ld = { tab: 'drivers', f: 'active', q: '', sel: null, follow: false, data: null };
const LD_ST = { free: ['ok', 'Free'], trip: ['accepted', 'On trip'], off: ['grey', 'Offline'] };
function liveRows() {
  const { drivers, rest, busy } = S.ld.data;
  const by = (a, b) => name(a.drivers).localeCompare(name(b.drivers));
  const trip = [...drivers, ...rest].filter((l) => busy.has(l.driver_id)).sort(by);
  const free = drivers.filter((l) => !busy.has(l.driver_id)).sort(by);
  const offline = rest.filter((l) => !busy.has(l.driver_id));
  return { active: [...free, ...trip], free, trip, offline };
}
const VSHORT = { bike: 'Bike', auto: 'Auto', ace: 'Tata Ace', pickup: 'Pickup', big: 'Tata 407' };
// short vehicle name for the narrow list; rides and any other type keep their full name
const vShort = (id) => { const t = S.vtypes[id] || ''; return /\(|tata 407/i.test(t) ? VSHORT[vehKind(t)] : t; };
const liveState = (id) => (S.ld.data.busy.has(id) ? 'trip' : S.ld.data.drivers.some((l) => l.driver_id === id) ? 'free' : 'off');
const seenTxt = (l, st) => (st !== 'off' && weakSignal(l) ? `<span class="nosig">No signal · ${ago(l.recorded_at)}</span>` : (st === 'off' ? 'Last seen ' : '') + ago(l.recorded_at));

function liveSide() {
  const R = liveRows(), { active } = S.ld.data, F = S.ld;
  $('#ldkpi').innerHTML = [['active', 'All active'], ['free', 'Free'], ['trip', 'On trip'], ['offline', 'Offline']]
    .map(([k, l]) => `<button class="ldk ${k} ${F.f === k ? 'on' : ''}" data-f="${k}" aria-pressed="${F.f === k}"><b>${R[k].length}</b><span>${l}</span></button>`).join('');
  $('#ldtabs').innerHTML = [['drivers', 'Drivers', R[F.f].length], ['orders', 'Live orders', active.length]]
    .map(([k, l, n]) => `<button class="tab ${F.tab === k ? 'on' : ''}" data-t="${k}">${l}<span class="c">${n}</span></button>`).join('');
  const term = F.q.trim().toLowerCase(), hit = (...a) => !term || a.join(' ').toLowerCase().includes(term);
  const box = $('#ldlist'), top = box.scrollTop;
  if (F.tab === 'drivers') {
    const rows = R[F.f].filter((l) => hit(name(l.drivers), l.drivers?.phone, mainVehicle(l.drivers)?.registration_number));
    const lost = S.ld.data.nowhere || [];
    box.innerHTML = (lost.length && F.f !== 'offline' ? `<div class="ldlost"><b>${lost.length} online, but no location</b><small>${esc(lost.map(name).join(', '))}. Ask them to turn on location on the phone.</small></div>` : '') + (rows.map((l) => {
      const v = mainVehicle(l.drivers), st = liveState(l.driver_id);
      return `<div class="ldr ${st} ${F.sel?.id === l.driver_id ? 'on' : ''}" role="button" tabindex="0" data-d="${esc(l.driver_id)}">
        <span class="vthumb">${vehPic(vehKind(S.vtypes[v?.vehicle_type_id]), st)}</span>
        <div class="tx"><b>${esc(name(l.drivers))}</b><small>${esc((v?.registration_number || 'No vehicle').toUpperCase())}${v ? ' · ' + esc(vShort(v.vehicle_type_id)) : ''}</small></div>
        <div class="rt">${chip(...LD_ST[st])}<small>${seenTxt(l, st)}</small></div></div>`;
    }).join('') || empty('drivers', term ? 'No driver matches this search' : { active: 'No drivers online right now.<br>Tap Offline to see where they were last.', free: 'No free drivers right now', trip: 'No driver is on a trip right now', offline: 'No offline drivers seen in the last 7 days' }[F.f]));
  } else {
    const rows = [...active].sort((a, b) => (b.status === 'pending') - (a.status === 'pending')).filter((o) => hit(shortId(o.id), name(o.customers), o.driver_name, o.pickup_address, o.dropoff_address));
    box.innerHTML = rows.map((o) => {
      const w = o.status === 'pending' ? waitMin(o) : null;
      return `<div class="ldo ${F.sel?.id === o.id ? 'on' : ''}" role="button" tabindex="0" data-o="${esc(o.id)}">
        <div class="hd"><b class="mono">#${shortId(o.id)}</b>${chip(o.status)}<span class="grow"></span><b>${rupees(o.estimated_fare)}</b></div>
        <div class="route small"><div class="p">${esc(o.pickup_address)}</div><div class="d">${esc(o.dropoff_address)}</div></div>
        <div class="small muted ft"><span>${esc(vShort(o.vehicle_type_id))} · ${esc(o.driver_name || name(o.customers))}</span>${w != null ? `<b class="${w >= 3 ? 'late' : 'wait'}">Waiting ${w} min</b>` : ''}</div>
        ${w != null ? `<button class="btn sm good" data-assign="${esc(o.id)}">${ico('drivers', 14)} Assign driver</button>` : ''}</div>`;
    }).join('') || empty('orders', term ? 'No order matches this search' : 'No live orders right now');
  }
  box.scrollTop = top;
}

// The card over the map for the picked driver or order.
function liveCard() {
  const el = $('#ldcard'), { data, sel } = S.ld;
  const l = sel?.kind === 'driver' && [...data.drivers, ...data.rest].find((x) => x.driver_id === sel.id);
  const o = sel && (sel.kind === 'order' ? data.active.find((x) => x.id === sel.id) : data.active.find((x) => x.driver_id === sel.id));
  if (!l && !(sel?.kind === 'order' && o)) { S.ld.sel = null; S.ld.follow = false; el.classList.remove('on'); return; }
  const trip = o ? `<div class="route"><div class="p">${esc(o.pickup_address)}</div><div class="d">${esc(o.dropoff_address)}</div></div>` : '';
  if (l) {
    const v = mainVehicle(l.drivers), st = liveState(l.driver_id), ph = l.drivers?.phone;
    el.innerHTML = `<div class="hd ${st}"><span class="vthumb">${vehPic(vehKind(S.vtypes[v?.vehicle_type_id]), st)}</span>
      <div class="tx"><b>${esc(name(l.drivers))}</b><small>${num(l.drivers?.rating) ? `<span class="star">★</span> ${num(l.drivers.rating).toFixed(1)} · ` : ''}${esc(S.vtypes[v?.vehicle_type_id] || 'No vehicle')}</small></div><button class="x" data-a="close" aria-label="Close">×</button></div>
      <div class="meta">${v ? `<span class="plate">${esc((v.registration_number || '').toUpperCase())}</span>` : ''}${chip(...LD_ST[st])}<small>${seenTxt(l, st)}</small></div>
      ${o ? `<div class="tripbox"><div class="small"><b class="mono">#${shortId(o.id)}</b> <span class="muted">${esc(STATUS[o.status])} · ${rupees(o.estimated_fare)}</span></div>${trip}</div>` : ''}
      <div class="acts">${ph ? `<a class="btn sm good" href="tel:${esc(ph)}">Call</a>` : ''}${st !== 'off' ? `<button class="btn sm ${S.ld.follow ? 'sel' : ''}" data-a="follow" aria-pressed="${S.ld.follow}">${S.ld.follow ? 'Following' : 'Follow'}</button>` : ''}<button class="btn sm" data-a="driver">Profile</button>${o ? '<button class="btn sm" data-a="order">Order</button>' : ''}</div>`;
  } else {
    const free = o.status === 'pending' && o.pickup_lat != null ? data.drivers.filter((d) => !d.stale && !data.busy.has(d.driver_id) && vehKind(S.vtypes[mainVehicle(d.drivers)?.vehicle_type_id]) === vehKind(S.vtypes[o.vehicle_type_id]))
      .map((d) => ({ d, km: L.latLng(num(d.latitude), num(d.longitude)).distanceTo([num(o.pickup_lat), num(o.pickup_lng)]) / 1000 })).sort((a, b) => a.km - b.km).slice(0, 3) : null;
    el.innerHTML = `<div class="hd"><div class="tx"><b class="mono">#${shortId(o.id)}</b><small>${esc(S.vtypes[o.vehicle_type_id] || '')} · ${rupees(o.estimated_fare)} · ${esc(name(o.customers))}</small></div><button class="x" data-a="close" aria-label="Close">×</button></div>
      <div class="meta">${chip(o.status)}<small>${o.status === 'pending' ? `Waiting ${waitMin(o)} min` : esc(o.driver_name || '')}</small></div><div class="tripbox">${trip}</div>
      ${free ? `<div class="near"><small>Nearest free drivers for this vehicle</small>${free.map(({ d, km }) => `<button data-near="${esc(d.driver_id)}"><span>${esc(name(d.drivers))}</span><b>${km.toFixed(1)} km</b></button>`).join('') || '<span class="small muted">None online right now</span>'}</div>` : ''}
      <div class="acts">${o.status === 'pending' ? '<button class="btn sm good" data-a="assign">Assign driver</button>' : ''}<button class="btn sm" data-a="order">Order details</button></div>`;
  }
  el.classList.add('on');
}
function livePaint() {
  const F = S.ld, rows = [...liveRows()[F.f]];
  // a picked driver stays on the map even when the filter would hide them
  if (F.sel?.kind === 'driver' && !rows.some((l) => l.driver_id === F.sel.id)) { const l = [...F.data.drivers, ...F.data.rest].find((x) => x.driver_id === F.sel.id); if (l) rows.push(l); }
  // orders follow the filter too, the picked one always stays
  const active = F.data.active.filter((o) => F.f === 'active' || (F.f === 'free' && o.status === 'pending') || (F.f === 'trip' && o.status !== 'pending') || (F.sel && (F.sel.id === o.id || F.sel.id === o.driver_id)));
  const r = paintMap(S.lmap, { ...F.data, active }, S.llayer, { rows, sel: F.sel, onDriver: (id) => livePick('driver', id), onOrder: (id) => livePick('order', id) });
  S.llayer = r.layer;
  return r.pts;
}
function liveFit(pts, maxZoom = 14) {
  if (!pts.length) return S.lmap.setView(CHENNAI, 12);
  // keep the points clear of the card: it sits on the left on a computer, at the bottom on a phone
  const card = $('#ldcard'), on = card.classList.contains('on'), phone = innerWidth <= 900;
  S.lmap.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [phone ? 50 : on ? 700 : 390, 90], paddingBottomRight: [phone ? 50 : 80, on && phone ? card.offsetHeight + 40 : 60], maxZoom });
}
function livePick(kind, id) {
  S.ld.sel = id ? { kind, id } : null;
  S.ld.follow = false;
  liveCard();
  liveSide();
  livePaint();
  if (!S.ld.sel) return;
  if (innerWidth > 900) $('.ldr.on, .ldo.on')?.scrollIntoView({ block: 'nearest' });
  const { data } = S.ld, pts = [];
  const o = data.active.find((x) => x.id === id || x.driver_id === id), d = [...data.drivers, ...data.rest].find((x) => x.driver_id === (kind === 'driver' ? id : o?.driver_id));
  if (d) pts.push([num(d.latitude), num(d.longitude)]);
  if (o?.pickup_lat != null) pts.push([num(o.pickup_lat), num(o.pickup_lng)]);
  if (o?.dropoff_lat != null) pts.push([num(o.dropoff_lat), num(o.dropoff_lng)]);
  if (pts.length) liveFit(pts, 15);
}
// "Arun is online" at the top of the map, for a few seconds. Tap it to go to that partner.
function liveNote(l, on) {
  const box = $('#ldnotes');
  if (!box) return;
  const v = mainVehicle(l.drivers), b = document.createElement('button');
  b.className = 'ldnote ' + (on ? 'free' : 'off');
  b.dataset.d = l.driver_id;
  b.innerHTML = `${vehPic(vehKind(S.vtypes[v?.vehicle_type_id]), on ? 'free' : 'off')}<span><b>${esc(name(l.drivers))}</b><small>${on ? 'is online now' : 'went offline'}</small></span>`;
  box.prepend(b);
  while (box.children.length > 2) box.lastChild.remove();
  setTimeout(() => { b.classList.add('bye'); setTimeout(() => b.remove(), 350); }, 5000);
}
const liveSoon = debounce(() => { if (S.route === 'live' && $('#ldlist')) { liveSide(); liveCard(); } }, 400);
const styleBtns = () => ['light', 'dark', ...(googleOk() ? ['satellite'] : [])].map((k) => `<button class="${mapStyle() === k ? 'on' : ''}" data-style="${k}" aria-pressed="${mapStyle() === k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('');

PAGES.live = async (el, quiet) => {
  const fresh = !quiet || !$('#lmap');
  if (fresh) {
    el.innerHTML = `<div class="ld" id="ld">
      <aside class="ldside"><div class="ldkpi" id="ldkpi"></div><div class="tabs" id="ldtabs"></div>${searchBox('ldq', 'Name, phone, vehicle, order', S.ld.q)}<div class="ldlist" id="ldlist"><div class="skeleton" style="height:64px"></div><div class="skeleton" style="height:64px"></div></div></aside>
      <div class="ldmap"><div class="mapbox" id="lmap"></div>
        <div class="ldlegend"><span class="free">Free</span><span class="trip">On trip</span><span class="off">Offline</span><span class="pick">Pickup</span><span class="drop">Drop</span></div>
        <div class="ldtools"><div class="ldseg" id="ldstyle">${styleBtns()}</div><button class="ldbtn" id="ldfit" title="Show everyone" aria-label="Show everyone">${ico('fit', 17)}</button><button class="ldbtn" id="ldfull" title="Full screen" aria-label="Full screen">${ico('full', 17)}</button></div>
        <div class="ldnotes" id="ldnotes" aria-live="polite"></div><div class="ldcard" id="ldcard"></div></div></div>`;
    S.lmap = makeMap($('#lmap'), 11);
    S.llayer = null;
    const box = $('#ld');
    $('#ldq').oninput = (e) => { S.ld.q = e.target.value; if (S.ld.data) liveSide(); };
    $('#ldstyle').onclick = (e) => {
      const k = e.target.dataset.style;
      if (!k) return;
      try { localStorage.setItem('jurto_map_style', k); } catch (_) {}
      setBase(S.lmap);
      $('#ldstyle').innerHTML = styleBtns();
    };
    $('#ldfit').onclick = () => { if (S.ld.data) { S.ld.follow = false; liveCard(); liveFit(livePaint()); } };
    // The whole page goes full screen, not only the map, so the driver and order drawers still open on top.
    const big = (on) => box.classList.toggle('big', on);
    const onFs = () => { if (!document.fullscreenElement) big(false); };
    $('#ldfull').onclick = () => {
      const on = !box.classList.contains('big');
      big(on);
      if (on) document.documentElement.requestFullscreen?.().catch(() => {});
      else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
    document.addEventListener('fullscreenchange', onFs);
    S.cleanup.push(() => { document.removeEventListener('fullscreenchange', onFs); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); });
    box.onclick = (e) => {
      if (!S.ld.data) return;
      const t = e.target.closest('[data-assign],[data-near],[data-a],[data-f],[data-t],[data-d],[data-o]');
      if (!t) return;
      const D = t.dataset, sel = S.ld.sel;
      if (D.assign) return assignDriver(D.assign);
      if (D.near) return livePick('driver', D.near);
      if (D.f) { S.ld.f = D.f; S.ld.tab = 'drivers'; liveSide(); return liveFit(livePaint()); }
      if (D.t) { S.ld.tab = D.t; return liveSide(); }
      if (D.d) return livePick('driver', D.d);
      if (D.o) return livePick('order', D.o);
      if (D.a === 'close') return livePick(null, null);
      if (!sel) return;
      const o = S.ld.data.active.find((x) => x.id === sel.id || x.driver_id === sel.id);
      if (D.a === 'driver') return openDriver(sel.id);
      if (D.a === 'order' && o) return openOrder(o.id);
      if (D.a === 'assign' && o) return assignDriver(o.id);
      if (D.a === 'follow') {
        S.ld.follow = !S.ld.follow;
        const p = S.lmap._drv?.get(sel.id)?.mk.getLatLng();
        if (S.ld.follow && p) S.lmap.setView(p, Math.max(15, S.lmap.getZoom()));
        liveCard();
      }
    };
    box.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.ldr,.ldo')) { e.preventDefault(); e.target.click(); } };
  }
  const data = await liveData();
  if (S.route !== 'live' || !$('#ldlist')) return; // left the page while loading
  const was = S.ld.on, on = new Map(data.drivers.map((l) => [l.driver_id, l]));
  S.ld.on = on;
  if (!fresh && was) {
    for (const [id, l] of on) if (!was.has(id)) liveNote(l, true);
    for (const [id, l] of was) if (!on.has(id)) liveNote(l, false);
  }
  S.ld.data = data;
  const n = liveRows();
  $('#psub').textContent = `${n.active.length} drivers active · ${n.trip.length} on a trip · ${data.active.length} live orders`;
  liveCard();
  liveSide();
  const pts = livePaint();
  // someone new outside the view: open the map up to them, unless a partner or order is picked
  const out = was && [...on].some(([id, l]) => !was.has(id) && !S.lmap.getBounds().contains([num(l.latitude), num(l.longitude)]));
  if (fresh || (out && !S.ld.sel)) liveFit(pts);
};

/* ---------- orders ---------- */
function orderTable(rows) {
  if (!rows.length) return empty('orders', 'No orders');
  return `<div class="tbl-wrap" style="border:0"><table><thead><tr><th>Order</th><th>Customer</th><th>Route</th><th>Vehicle</th><th class="right">Fare</th><th>Status</th></tr></thead><tbody>
    ${rows.map((o) => `<tr class="row" data-o="${o.id}">
      <td><b class="mono">#${shortId(o.id)}</b><div class="small muted">${fmtDate(o.created_at)}</div></td>
      <td><div class="who"><span class="avatar">${initial(o.customers)}</span><div><b>${esc(name(o.customers))}</b><small>${esc(o.customers?.phone || '')}</small></div></div></td>
      <td><div class="route small"><div class="p">${esc(o.pickup_address)}</div><div class="d">${esc(o.dropoff_address)}</div></div></td>
      <td class="nowrap small">${esc(S.vtypes[o.vehicle_type_id] || '—')}</td>
      <td class="right strong nowrap">${rupees(o.final_fare ?? o.estimated_fare)}${o.payment_method ? `<div class="small muted">${esc(o.payment_method)}</div>` : ''}</td>
      <td>${chip(o.status)}${o.status === 'cancelled' ? `<div class="small muted" style="margin-top:4px">${esc(reason(o))}</div>` : ''}</td></tr>`).join('')}
  </tbody></table></div>`;
}
function wireOrderRows(el) { $$('tr[data-o]', el).forEach((r) => (r.onclick = () => openOrder(r.dataset.o))); }

S.ordersTab = 'all';
S.ordersDays = '';
S.ordersVt = '';
PAGES.orders = async (el, quiet) => {
  if (quiet && document.activeElement?.closest('.toolbar')) return; // do not redraw under someone who is typing
  const tab = S.ordersTab, find = await orderFilter(S.ordersQ || '');
  const make = () => {
    let x = sb.from('orders').select('id,status,created_at,estimated_fare,final_fare,discount,platform_fee,driver_earning,estimated_distance_km,driver_name,payment_method,pickup_address,dropoff_address,vehicle_type_id,cancellation_reason,customers(first_name,last_name,phone)').order('created_at', { ascending: false }).order('id');
    if (tab === 'live') x = x.in('status', ['pending', 'accepted', 'in_transit']);
    else if (tab !== 'all') x = x.eq('status', tab);
    if (S.ordersDays) x = x.gte('created_at', daysAgo(Number(S.ordersDays) - 1));
    if (S.ordersVt) x = x.eq('vehicle_type_id', S.ordersVt);
    if (find) x = x.or(find);
    return x;
  };
  const rows = await q(make().limit(300));
  const tabs = [['all', 'All'], ['live', 'Live'], ['scheduled', 'Scheduled'], ['completed', 'Delivered'], ['cancelled', 'Cancelled']];
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`;
  el.innerHTML = `
  <div class="toolbar">
    <div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${tab === k ? 'on' : ''}" data-t="${k}">${l}</button>`).join('')}</div>
    <select class="input" id="od" aria-label="Dates">${[['', 'Any date'], ['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days']].map(([v, l]) => opt(v, l, S.ordersDays)).join('')}</select>
    <select class="input" id="ov" aria-label="Vehicle">${opt('', 'All vehicles', S.ordersVt)}${(S.vtypeRows || []).filter((v) => v.is_active).map((v) => opt(v.id, v.type_name, S.ordersVt)).join('')}</select>
    <div class="grow"></div>
    ${searchBox('oq', 'Order, phone, address, driver', S.ordersQ)}
    <button class="btn" id="ocsv">${ico('down', 15)} Excel</button>
  </div>
  <div class="tbl-wrap">${orderTable(rows)}</div>
  <p class="small dim">${rows.length === 300 ? 'Showing the latest 300. The Excel download has all of them.' : ''}</p>`;
  $('#psub').textContent = `${rows.length}${rows.length === 300 ? '+' : ''} orders`;
  $$('.tab', el).forEach((b) => (b.onclick = () => { S.ordersTab = b.dataset.t; PAGES.orders(el); }));
  $('#od').onchange = (e) => { S.ordersDays = e.target.value; PAGES.orders(el); };
  $('#ov').onchange = (e) => { S.ordersVt = e.target.value; PAGES.orders(el); };
  $('#ocsv').onclick = async () => { try { ordersCsv(await all(make), 'orders'); } catch (e) { fail(e); } };
  const oq = $('#oq');
  oq.oninput = debounce(() => { S.ordersQ = oq.value; PAGES.orders(el).then(() => { const n = $('#oq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }).catch(fail); }, 350);
  wireOrderRows(el);
};

async function openOrder(id) {
  const body = openDrawer('Order #' + shortId(id));
  try {
    const o = await q(sb.from('orders').select('*, customers(id,first_name,last_name,phone,email), drivers(id,first_name,last_name,phone,rating)').eq('id', id).single());
    const [ratings, pays] = await Promise.all([
      q(sb.from('order_ratings').select('rater_role,rating,comment').eq('order_id', id)),
      q(sb.from('payments').select('amount,status,razorpay_payment_id,paid_at').eq('order_id', id)),
    ]);
    $('#dhead').innerHTML = chip(o.status);
    const stops = Array.isArray(o.stops) ? o.stops : [];
    const tl = [
      ['Booked', o.created_at, true],
      o.scheduled_at && ['Scheduled for', o.scheduled_at, true],
      [o.assigned_by ? 'Driver assigned by JURTO' : 'Driver assigned', o.accepted_at],
      ['Arrived at pickup', o.arrived_at],
      ['Trip started', o.started_at],
      ['Reached drop', o.drop_arrived_at],
      o.status === 'cancelled' ? ['Cancelled' + (o.cancelled_by ? ' by ' + o.cancelled_by : ''), o.cancelled_at || o.updated_at, 'bad'] : ['Delivered', o.completed_at],
    ].filter(Boolean);
    const fare = num(o.final_fare ?? o.estimated_fare);
    body.innerHTML = `
      <div class="sec"><h4>Route</h4><div class="route" style="max-width:none">
        <div class="p">${esc(o.pickup_address)}</div>
        ${stops.map((s, i) => `<div class="small muted" style="padding-left:16px">Stop ${i + 1}: ${esc(s.address)}${s.receiver_name ? ' · ' + esc(s.receiver_name) : ''}</div>`).join('')}
        <div class="d">${esc(o.dropoff_address)}</div></div>
        <div class="mapbox" id="omap" style="height:200px;margin-top:12px"></div></div>
      <div class="sec"><h4>Timeline</h4><div class="timeline">${tl.map(([l, ts, st]) => `<div class="tl ${st === 'bad' ? 'bad' : ts ? 'done' : ''}"><i></i><b>${esc(l)}</b><span>${ts ? fmtDate(ts) : '—'}</span></div>`).join('')}</div>
        ${o.cancellation_reason ? `<div class="small" style="margin-top:6px">Reason: <b>${esc(reason(o))}</b></div>` : ''}</div>
      <div class="grid" style="grid-template-columns:1fr 1fr">
        <div class="sec"><h4>Customer</h4><div class="who" style="cursor:pointer" id="ocust"><span class="avatar">${initial(o.customers)}</span><div><b>${esc(name(o.customers))}</b><small><a href="tel:${esc(o.customers?.phone)}">${esc(o.customers?.phone || '')}</a></small></div></div>
          ${o.receiver_name || o.receiver_phone ? `<div class="small muted" style="margin-top:10px">Receiver: ${esc(o.receiver_name || '')} <a href="tel:${esc(o.receiver_phone)}">${esc(o.receiver_phone || '')}</a></div>` : ''}</div>
        <div class="sec"><h4>Driver</h4>${o.drivers ? `<div class="who" style="cursor:pointer" id="odrv"><span class="avatar">${initial(o.drivers)}</span><div><b>${esc(name(o.drivers))}</b><small><a href="tel:${esc(o.drivers.phone)}">${esc(o.drivers.phone || '')}</a> · ⭐ ${num(o.drivers.rating).toFixed(1)}</small></div></div>
          <div class="small muted" style="margin-top:10px">${esc(o.vehicle_model || '')} ${esc((o.vehicle_number || '').toUpperCase())}</div>` : `<span class="muted">Not assigned</span>${o.status === 'pending' ? `<div style="margin-top:10px"><button class="btn sm primary" data-assign="${o.id}">${ico('drivers', 15)} Assign driver</button></div>` : ''}`}</div>
      </div>
      <div class="sec"><h4>Fare</h4><div class="fare">
        <div><span class="muted">${esc(S.vtypes[o.vehicle_type_id] || 'Vehicle')} · ${num(o.estimated_distance_km).toFixed(1)} km</span><span>${rupees2(o.estimated_fare)}</span></div>
        ${num(o.waiting_charge) ? `<div><span class="muted">Waiting charge</span><span>${rupees2(o.waiting_charge)}</span></div>` : ''}
        ${num(o.discount) ? `<div><span class="muted">Discount${o.promo_code ? ' (' + esc(o.promo_code) + ')' : ''}${num(o.coins_used) ? ' incl. ' + num(o.coins_used) + ' coins' : ''}</span><span style="color:var(--pos)">− ${rupees2(o.discount)}</span></div>` : ''}
        <div class="tot"><span>Customer pays</span><span>${rupees2(o.payable_fare ?? fare)}</span></div>
        ${o.platform_fee != null ? `<div class="small"><span class="muted">JURTO commission (${num(o.commission_percent)}%)</span><span>${rupees2(o.platform_fee)}</span></div><div class="small"><span class="muted">Driver earning</span><span>${rupees2(o.driver_earning)}</span></div>` : ''}
        <div class="small"><span class="muted">Payment</span><span>${esc(o.payment_method || '—')} ${o.is_paid ? chip('ok', 'Paid') : o.payment_method === 'cash' ? '' : chip('grey', 'Unpaid')}</span></div>
        ${pays.map((p) => `<div class="small"><span class="muted">Razorpay ${esc(p.razorpay_payment_id || '')}</span><span>${rupees2(p.amount)} · ${esc(p.status)}</span></div>`).join('')}
      </div></div>
      ${ratings.length ? `<div class="sec"><h4>Ratings</h4>${ratings.map((r) => `<div class="small"><b>${'⭐'.repeat(r.rating)}</b> by ${esc(r.rater_role)} ${r.comment ? '· “' + esc(r.comment) + '”' : ''}</div>`).join('')}</div>` : ''}
      <div class="sec"><h4>Actions</h4><div class="actions">
        ${o.status === 'pending' ? `<button class="btn primary" data-assign="${o.id}">${ico('drivers', 15)} Assign driver</button>` : ''}
        ${['pending', 'scheduled', 'accepted', 'in_transit'].includes(o.status) ? '<button class="btn bad" id="ocancel">Cancel order</button>' : ''}
        ${o.share_token ? `<a class="btn" target="_blank" rel="noopener" href="${TRACK_BASE}?t=${esc(o.share_token)}">Open tracking link ↗</a>` : ''}
        <button class="btn ghost" id="ocopy">Copy order ID</button>
      </div><div class="small dim" style="margin-top:8px">ID ${esc(o.id)}</div></div>`;
    const m = makeMap($('#omap'), 12);
    const pts = [];
    if (o.pickup_lat != null) { const p = [num(o.pickup_lat), num(o.pickup_lng)]; pts.push(p); L.marker(p, { icon: stopIcon('pick') }).addTo(m); }
    for (const s of stops) if (s.lat != null) pts.push([num(s.lat), num(s.lng)]);
    if (o.dropoff_lat != null) { const d = [num(o.dropoff_lat), num(o.dropoff_lng)]; pts.push(d); L.marker(d, { icon: stopIcon('drop') }).addTo(m); }
    if (pts.length > 1) { L.polyline(pts, { color: '#4F46E5', weight: 4, opacity: .85 }).addTo(m); m.fitBounds(L.latLngBounds(pts).pad(0.3)); }
    setTimeout(() => m.invalidateSize(), 300);
    if (o.customers) $('#ocust').onclick = () => openCustomer(o.customers.id);
    if (o.drivers) $('#odrv').onclick = () => openDriver(o.drivers.id);
    $$('[data-assign]', body).forEach((b) => (b.onclick = () => assignDriver(o.id)));
    $('#ocopy').onclick = () => navigator.clipboard?.writeText(o.id).then(() => toast('Copied', 'ok'));
    const c = $('#ocancel');
    if (c) c.onclick = async () => {
      const v = await ask({ title: 'Cancel this order?', text: 'The customer and driver get a notification. Paid orders and used coins are refunded automatically.', danger: true, ok: 'Cancel order',
        fields: [{ name: 'reason', label: 'Reason', type: 'select', value: 'admin', options: [['admin', 'Cancelled by JURTO support'], ['customer_request', 'Customer asked to cancel'], ['no_driver_found', 'No driver available'], ['fraud', 'Suspected fraud']] }] });
      if (!v) return;
      try {
        await q(sb.from('orders').update({ status: 'cancelled', cancelled_by: 'admin', cancellation_reason: v.reason, cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id));
        toast('Order cancelled', 'ok');
        openOrder(id);
        refreshSoon();
      } catch (e) { fail(e); }
    };
  } catch (e) { body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---------- drivers ---------- */
S.drvTab = 'all';
async function driverBalances() {
  const rows = await all(() => sb.from('driver_wallet_ledger').select('driver_id,amount').order('id'), 1e6);
  const m = {};
  for (const r of rows) m[r.driver_id] = (m[r.driver_id] || 0) + num(r.amount);
  return m;
}
PAGES.drivers = async (el) => {
  const [drivers, bal] = await Promise.all([
    q(sb.from('drivers').select('id,first_name,last_name,phone,is_active,is_verified,is_online,rating,total_rides,created_at,fleet_owner_id,fleet_owners(business_name),vehicles(registration_number,model,vehicle_type_id,is_active),driver_documents(status)').order('created_at', { ascending: false }).limit(1000)),
    driverBalances(),
  ]);
  const counts = {
    all: drivers.length,
    online: drivers.filter((d) => d.is_online && d.is_active).length,
    verify: drivers.filter((d) => d.is_active && (!d.is_verified || (d.driver_documents || []).some((x) => x.status === 'pending'))).length,
    dues: drivers.filter((d) => (bal[d.id] || 0) < 0).length,
    blocked: drivers.filter((d) => !d.is_active).length,
  };
  const tab = S.drvTab;
  let rows = drivers.filter((d) => tab === 'all' ? true : tab === 'online' ? d.is_online && d.is_active : tab === 'verify' ? d.is_active && (!d.is_verified || (d.driver_documents || []).some((x) => x.status === 'pending')) : tab === 'dues' ? (bal[d.id] || 0) < 0 : !d.is_active);
  const term = (S.drvQ || '').toLowerCase();
  if (term) rows = rows.filter((d) => [name(d), d.phone, ...(d.vehicles || []).map((v) => v.registration_number)].join(' ').toLowerCase().includes(term));
  const tabs = [['all', 'All'], ['online', 'Online'], ['verify', 'To verify'], ['dues', 'Owe dues'], ['blocked', 'Blocked']];
  const oweTotal = Object.values(bal).filter((v) => v < 0).reduce((a, v) => a - v, 0);
  el.innerHTML = `
  ${stats([
    ['drivers', 'blue', 'Drivers', counts.all, `${drivers.filter((d) => new Date(d.created_at) > weekAgo()).length} joined this week`],
    ['activity', 'green', 'Online now', counts.online, `${drivers.filter((d) => d.is_verified && d.is_active).length} verified`],
    ['shield', counts.verify ? 'red' : 'grey', 'To verify', counts.verify, 'new drivers or documents'],
    ['rupee', counts.dues ? 'amber' : 'grey', 'Dues owed', rupees(oweTotal), `${counts.dues} drivers`],
  ])}
  <div class="toolbar">
    <div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${tab === k ? 'on' : ''}" data-t="${k}">${l}<span class="c">${counts[k]}</span></button>`).join('')}</div>
    <div class="grow"></div>${searchBox('dq', 'Name, phone, vehicle number', S.drvQ)}
  </div>
  <div class="tbl-wrap">${rows.length ? `<table><thead><tr><th>Driver</th><th>Vehicle</th><th>Status</th><th class="right">Trips</th><th class="right">Rating</th><th class="right">Wallet</th><th>Joined</th></tr></thead><tbody>
    ${rows.map((d) => {
      const v = (d.vehicles || []).find((x) => x.is_active) || (d.vehicles || [])[0];
      const b = bal[d.id] || 0;
      const pend = (d.driver_documents || []).filter((x) => x.status === 'pending').length;
      return `<tr class="row" data-d="${d.id}">
        <td><div class="who"><span class="avatar">${initial(d)}</span><div><b>${esc(name(d))}</b><small>${esc(d.phone || '')}${d.fleet_owners ? ' · ' + esc(d.fleet_owners.business_name || 'Fleet') : ''}</small></div></div></td>
        <td class="small">${v ? `<b class="mono">${esc((v.registration_number || '').toUpperCase())}</b><div class="muted">${esc(S.vtypes[v.vehicle_type_id] || '')}</div>` : '<span class="dim">No vehicle</span>'}</td>
        <td>${!d.is_active ? chip('no', 'Blocked') : !d.is_verified ? chip('pending', 'Not verified') : d.is_online ? chip('ok', 'Online') : chip('grey', 'Offline')}${pend ? ` <span class="chip pending">${pend} docs</span>` : ''}</td>
        <td class="right">${num(d.total_rides)}</td><td class="right"><span class="star">★</span> ${num(d.rating).toFixed(1)}</td>
        <td class="right strong" style="color:${b < 0 ? 'var(--red2)' : b > 0 ? 'var(--pos)' : 'inherit'}">${b < 0 ? '−' : ''}${rupees(Math.abs(b))}</td>
        <td class="small muted nowrap">${fmtDate(d.created_at)}</td></tr>`;
    }).join('')}</tbody></table>` : empty('drivers', 'No drivers here')}</div>`;
  $('#psub').textContent = `${counts.online} online · ${counts.verify} to verify`;
  $$('.tab', el).forEach((b) => (b.onclick = () => { S.drvTab = b.dataset.t; PAGES.drivers(el); }));
  const dq = $('#dq');
  dq.oninput = debounce(() => { S.drvQ = dq.value; PAGES.drivers(el).then(() => { const n = $('#dq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 300);
  $$('tr[data-d]', el).forEach((r) => (r.onclick = () => openDriver(r.dataset.d)));
};

/* ---------- assign a driver by hand ---------- */
const ASSIGN_ERR = {
  driver_on_a_trip: 'This driver is already on a trip.',
  vehicle_type_mismatch: 'This driver has no active vehicle of the booked type.',
  order_not_available: 'This order is no longer waiting for a driver.',
  driver_not_eligible: 'This driver is blocked or not verified.',
};
async function assignDriver(orderId) {
  const body = openDrawer('Assign driver · #' + shortId(orderId));
  try {
    const [o, list] = await Promise.all([
      q(sb.from('orders').select('id,status,pickup_address,dropoff_address,estimated_fare,vehicle_type_id,created_at').eq('id', orderId).single()),
      q(sb.rpc('admin_driver_candidates', { p_order: orderId })),
    ]);
    $('#dhead').innerHTML = chip(o.status);
    const free = list.filter((d) => d.online && !d.busy).length;
    body.innerHTML = `
      <div class="sec"><div class="route small"><div class="p">${esc(o.pickup_address)}</div><div class="d">${esc(o.dropoff_address)}</div></div>
        <div class="small muted" style="margin-top:8px">${esc(S.vtypes[o.vehicle_type_id] || '')} · ${rupees(o.estimated_fare)} · booked ${ago(o.created_at)}</div></div>
      <div class="small muted">${list.length ? `${list.length} drivers with a ${esc(S.vtypes[o.vehicle_type_id] || 'matching')} vehicle · <b>${free} free and online</b>. Nearest first. Call the driver before assigning if they are offline.` : ''}</div>
      ${list.length ? `<div class="cands">${list.map((d) => `<div class="cand ${d.busy ? 'off' : ''}">
        <span class="avatar">${esc((d.name || 'D')[0].toUpperCase())}</span>
        <div class="cm"><b>${esc(d.name || 'Driver')}</b>
          <div class="small muted"><span class="mono">${esc((d.vehicle || '').toUpperCase())}</span> · <a href="tel:${esc(d.phone)}">${esc(d.phone || '')}</a> · <span class="star">★</span> ${num(d.rating).toFixed(1)}</div>
          <div class="tags">${d.busy ? chip('pending', 'On a trip') : d.online ? chip('ok', 'Online') : chip('grey', 'Offline' + (d.last_seen ? ' · seen ' + ago(d.last_seen) : ''))}
            ${d.declined ? chip('no', 'Passed on this order') : ''}${d.over_limit ? chip('no', 'Dues ' + rupees(d.dues)) : ''}</div></div>
        <div class="ck">${d.km != null ? `<b>${num(d.km).toFixed(1)} km</b><span>from pickup</span>` : '<span>no location</span>'}
          <button class="btn sm ${d.busy ? '' : 'primary'}" data-pick="${d.id}" ${d.busy ? 'disabled' : ''}>Assign</button></div>
      </div>`).join('')}</div>` : empty('drivers', 'No verified driver has an active vehicle of this type yet.')}`;
    $$('[data-pick]', body).forEach((b) => (b.onclick = async () => {
      const d = list.find((x) => x.id === b.dataset.pick);
      const v = await ask({ title: 'Assign this trip?', ok: 'Assign',
        text: `<b>${esc(d.name || 'Driver')}</b> gets the trip now and a notification on the phone. The customer is told the driver is on the way.${d.online ? '' : '<br><br>⚠️ This driver is offline. Call them first so they open the app.'}${d.over_limit ? '<br><br>⚠️ This driver owes more than the dues limit.' : ''}` });
      if (!v) return;
      b.disabled = true;
      try {
        await q(sb.rpc('admin_assign_driver', { p_order: orderId, p_driver: d.id }));
        toast(`Trip assigned to <b>${esc(d.name || 'driver')}</b>`, 'ok');
        openOrder(orderId);
        if (['dashboard', 'live', 'orders'].includes(S.route)) PAGES[S.route]($('#page'), true).catch(() => {});
      } catch (e) {
        b.disabled = false;
        const k = Object.keys(ASSIGN_ERR).find((x) => String(e.message).includes(x));
        fail(k ? ASSIGN_ERR[k] : e);
      }
    }));
  } catch (e) { body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

const DOC_LABEL = { driving_license: 'Driving licence', rc_book: 'RC book', id_proof: 'ID proof', insurance: 'Insurance', profile_photo: 'Photo', vehicle_photo: 'Vehicle photo' };
async function openDriver(id) {
  const body = openDrawer('Driver');
  try {
    const [d, docs, ledger, bank, trips] = await Promise.all([
      q(sb.from('drivers').select('*, fleet_owners(business_name), vehicles(id,registration_number,model,color,vehicle_type_id,is_active)').eq('id', id).single()),
      q(sb.from('driver_documents').select('*').eq('driver_id', id).order('created_at', { ascending: false })),
      q(sb.from('driver_wallet_ledger').select('entry_type,amount,note,created_at,order_id').eq('driver_id', id).order('created_at', { ascending: false }).limit(200)),
      q(sb.from('driver_bank_accounts').select('*').eq('driver_id', id).maybeSingle()),
      q(sb.from('orders').select('id,status,created_at,final_fare,estimated_fare,driver_earning').eq('driver_id', id).order('created_at', { ascending: false }).limit(10)),
    ]);
    const bal = ledger.reduce((t, r) => t + num(r.amount), 0);
    $('#dtitle').textContent = name(d);
    $('#dhead').innerHTML = !d.is_active ? chip('no', 'Blocked') : !d.is_verified ? chip('pending', 'Not verified') : d.is_online ? chip('ok', 'Online') : chip('grey', 'Offline');
    const urls = await Promise.all(docs.map(async (x) => {
      if (!x.document_url) return '';
      if (/^https?:/.test(x.document_url)) return x.document_url;
      const { data } = await sb.storage.from('kyc-docs').createSignedUrl(x.document_url, 900);
      return data?.signedUrl || '';
    }));
    body.innerHTML = `
      <div class="sec"><div class="who"><span class="avatar" style="width:52px;height:52px;font-size:20px">${initial(d)}</span><div><b style="font-size:17px">${esc(name(d))}</b><small><a href="tel:${esc(d.phone)}">${esc(d.phone || '')}</a> · ${esc(d.email || '')}</small></div></div>
        <dl class="kv" style="margin-top:14px">
          <dt>Trips</dt><dd>${num(d.total_rides)} · ⭐ ${num(d.rating).toFixed(1)}</dd>
          <dt>Licence</dt><dd class="mono">${esc(d.license_number || '—')}${d.license_expiry ? ' · exp ' + esc(d.license_expiry) : ''}</dd>
          <dt>Fleet</dt><dd>${esc(d.fleet_owners?.business_name || 'Independent')}</dd>
          <dt>Joined</dt><dd>${fmtDate(d.created_at)}</dd>
          ${(d.vehicles || []).map((v) => `<dt>Vehicle</dt><dd><b class="mono">${esc((v.registration_number || '').toUpperCase())}</b> · ${esc(S.vtypes[v.vehicle_type_id] || '')} ${esc(v.model || '')} ${v.is_active ? '' : chip('grey', 'inactive')}</dd>`).join('')}
        </dl>
        <div class="actions" style="margin-top:14px">
          ${d.is_verified ? '<button class="btn" id="dunverify">Remove verification</button>' : '<button class="btn good" id="dverify">✓ Approve driver</button>'}
          ${d.is_active ? '<button class="btn bad" id="dblock">Block</button>' : '<button class="btn good" id="dunblock">Unblock</button>'}
        </div></div>
      <div class="sec" id="dride"></div>
      <div class="sec"><h4>Documents</h4>${docs.length ? `<div class="docs">${docs.map((x, i) => `<div class="doc">
          <div class="img" data-img="${esc(urls[i])}" style="${urls[i] ? `background-image:url('${esc(urls[i])}')` : ''}">${urls[i] ? '' : 'No file'}</div>
          <div class="meta"><b class="small">${esc(DOC_LABEL[x.document_type] || x.document_type)}</b>${chip(x.status === 'approved' ? 'ok' : x.status === 'rejected' || x.status === 'expired' ? 'no' : 'pending', x.status)}
            ${x.check_note || x.expiry_date || x.reject_reason ? `<small class="muted" style="flex-basis:100%">${esc([x.checked_by === 'auto' ? 'Auto' : '', x.check_note, x.expiry_date ? 'valid till ' + x.expiry_date : '', x.status === 'rejected' ? x.reject_reason : ''].filter(Boolean).join(' · '))}</small>` : ''}
            ${x.status !== 'approved' ? `<button class="btn sm good" data-doc="${x.id}" data-st="approved">Approve</button>` : ''}${x.status !== 'rejected' ? `<button class="btn sm bad" data-doc="${x.id}" data-st="rejected">Reject</button>` : ''}</div></div>`).join('')}</div>` : '<span class="muted">No documents uploaded</span>'}</div>
      <div class="sec"><h4>Wallet</h4>
        <div style="display:flex;align-items:center;gap:12px"><div style="font-size:26px;font-weight:900;color:${bal < 0 ? 'var(--red2)' : 'inherit'}">${bal < 0 ? '−' : ''}${rupees2(Math.abs(bal))}</div><span class="muted small">${bal < 0 ? 'owes JURTO (cash commission)' : 'payable to driver'}</span><span class="grow" style="flex:1"></span><button class="btn sm" id="dadj">Adjust</button></div>
        ${bank ? `<div class="small muted" style="margin-top:8px">Payout to: ${esc(bank.account_holder || '')} ${bank.upi_id ? '· UPI ' + esc(bank.upi_id) : ''} ${bank.account_number ? '· A/c ••' + esc(String(bank.account_number).slice(-4)) + ' ' + esc(bank.ifsc || '') : ''}</div>` : ''}
        <div style="margin-top:10px;max-height:240px;overflow:auto">${ledger.slice(0, 40).map((r) => `<div class="small" style="display:flex;gap:8px;padding:6px 0;border-bottom:1px solid var(--line)"><span class="muted nowrap">${fmtDate(r.created_at)}</span><span class="grow ellipsis" style="flex:1">${esc(r.note || r.entry_type)}</span><b style="color:${num(r.amount) < 0 ? 'var(--red2)' : 'var(--pos)'}">${num(r.amount) < 0 ? '−' : '+'}${rupees2(Math.abs(num(r.amount)))}</b></div>`).join('') || '<span class="muted small">No wallet entries</span>'}</div></div>
      <div class="sec"><h4>Recent trips</h4>${trips.length ? trips.map((o) => `<div class="small" style="display:flex;gap:8px;padding:6px 0;border-bottom:1px solid var(--line);cursor:pointer" data-o="${o.id}"><b class="mono">#${shortId(o.id)}</b><span class="muted">${fmtDate(o.created_at)}</span><span style="flex:1"></span>${chip(o.status)}<b>${rupees(o.final_fare ?? o.estimated_fare)}</b></div>`).join('') : '<span class="muted small">No trips yet</span>'}</div>`;
    const reload = () => { openDriver(id); if (S.route === 'drivers') PAGES.drivers($('#page')); };
    const upd = async (patch, msg) => { try { await q(sb.from('drivers').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)); toast(msg, 'ok'); reload(); } catch (e) { fail(e); } };
    $('#dverify') && ($('#dverify').onclick = async () => {
      // newest upload of each kind counts (docs are sorted newest first)
      const need = d.fleet_owner_id ? ['driving_license', 'id_proof'] : ['driving_license', 'rc_book', 'insurance', 'id_proof'];
      const open = need.filter((t) => docs.find((x) => x.document_type === t)?.status !== 'approved').map((t) => DOC_LABEL[t]);
      if (open.length && !(await ask({ title: 'Approve without these?', text: 'Not approved yet: ' + open.join(', ') + '.', danger: true, ok: 'Approve anyway' }))) return;
      upd({ is_verified: true }, '✓ Driver approved, they can go online now');
    });
    $('#dunverify') && ($('#dunverify').onclick = async () => (await ask({ title: 'Remove verification?', text: 'The driver will not be able to go online until approved again.', danger: true, ok: 'Remove' })) && upd({ is_verified: false, is_online: false }, 'Verification removed'));
    $('#dblock') && ($('#dblock').onclick = async () => (await ask({ title: 'Block this driver?', text: 'They go offline and cannot take orders.', danger: true, ok: 'Block' })) && upd({ is_active: false, is_online: false }, 'Driver blocked'));
    $('#dunblock') && ($('#dunblock').onclick = () => upd({ is_active: true }, 'Driver unblocked'));
    $$('[data-doc]', body).forEach((b) => (b.onclick = async () => {
      const ok = b.dataset.st === 'approved', doc = docs.find((x) => x.id === b.dataset.doc);
      const dated = ok && doc.document_type !== 'id_proof';
      let v = {};
      if (!ok || dated) {
        v = await ask(ok
          ? { title: 'Approve ' + (DOC_LABEL[doc.document_type] || 'document'), text: 'Add the last valid date so the driver is reminded before it ends.', good: true, ok: 'Approve', fields: [{ name: 'expiry', label: 'Valid till (optional)', type: 'date', value: doc.expiry_date || '' }] }
          : { title: 'Reject ' + (DOC_LABEL[doc.document_type] || 'document'), text: 'The driver sees this reason in the app.', danger: true, ok: 'Reject', fields: [{ name: 'reason', label: 'Reason', type: 'select', options: ['The photo is not clear. Please take it again.', 'This is the wrong document.', 'The name does not match your account.', 'The vehicle number does not match.', 'This document has expired.'].map((t) => [t, t]) }] });
        if (!v) return;
      }
      try { await q(sb.from('driver_documents').update({ status: b.dataset.st, verified_at: ok ? new Date().toISOString() : null, reject_reason: ok ? null : v.reason, checked_by: 'admin', ...(dated ? { expiry_date: v.expiry || null } : {}) }).eq('id', b.dataset.doc)); toast('Document ' + b.dataset.st, 'ok'); reload(); } catch (e) { fail(e); }
    }));
    $$('[data-img]', body).forEach((x) => x.dataset.img && (x.onclick = () => lightbox(x.dataset.img)));
    ridePermission(id, d);
    $$('[data-o]', body).forEach((x) => (x.onclick = () => openOrder(x.dataset.o)));
    $('#dadj').onclick = async () => {
      const v = await ask({ title: 'Adjust driver wallet', text: 'Use + to credit the driver, − to debit. Every change is kept in the ledger.',
        fields: [
          { name: 'type', label: 'Type', type: 'select', value: 'dues_payment', options: [['dues_payment', 'Dues paid to JURTO (cash/UPI received)'], ['adjustment', 'Manual adjustment']] },
          { name: 'amount', label: 'Amount (₹)', type: 'number', placeholder: 'e.g. 500 or -200', required: true },
          { name: 'note', label: 'Note', placeholder: 'Reason, UPI ref…', required: true },
        ] });
      if (!v) return;
      try { await q(sb.rpc('admin_wallet_adjust', { p_driver: id, p_amount: Number(v.amount), p_type: v.type, p_note: v.note })); toast('Wallet updated', 'ok'); reload(); } catch (e) { fail(e); }
    };
  } catch (e) { body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}
// Ride permission: which ride the driver's vehicle may take. Only after police verification.
async function ridePermission(driverId, d) {
  const box = $('#dride');
  const rides = (S.vtypeRows || []).filter((v) => v.service === 'ride');
  if (!box || !rides.length) return box && box.remove();
  const { data: vs, error } = await sb.from('vehicles').select('id,registration_number,vehicle_type_id,ride_type_id,is_active').eq('driver_id', driverId);
  if (error) return box.remove();
  box.innerHTML = `<h4>Rides (passengers)</h4>
    <div class="small muted" style="margin-bottom:8px">Give ride permission only after police verification. The vehicle keeps getting delivery orders too.</div>
    ${(vs || []).map((v) => `<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px"><b class="mono">${esc((v.registration_number || '').toUpperCase())}</b><span class="muted small">${esc(S.vtypes[v.vehicle_type_id] || '')}</span><span style="flex:1"></span>
      <select class="cell-in" data-ride="${esc(v.id)}" style="width:auto"><option value="">No rides</option>${rides.map((r) => `<option value="${esc(r.id)}" ${r.id === v.ride_type_id ? 'selected' : ''}>${esc(r.type_name)}</option>`).join('')}</select></div>`).join('') || '<span class="muted small">No vehicle</span>'}`;
  $$('[data-ride]', box).forEach((sel) => (sel.onchange = async () => {
    const to = sel.value || null;
    if (to && !d.is_verified) { toast('Approve the driver first', 'bad'); sel.value = ''; return; }
    if (to && !(await ask({ title: 'Allow passenger rides?', text: `${name(d)} will get ${S.vtypes[to]} requests on this vehicle. Confirm the police verification is done.`, ok: 'Allow rides' }))) { ridePermission(driverId, d); return; }
    try { await q(sb.from('vehicles').update({ ride_type_id: to }).eq('id', sel.dataset.ride)); toast(to ? '✓ Ride permission given' : 'Ride permission removed', 'ok'); } catch (e) { fail(e); ridePermission(driverId, d); }
  }));
}
function lightbox(src) {
  const lb = document.createElement('div');
  lb.className = 'lightbox';
  lb.innerHTML = `<img src="${esc(src)}" alt="">`;
  lb.onclick = () => lb.remove();
  document.body.append(lb);
}

/* ---------- customers ---------- */
S.custTab = 'all';
PAGES.customers = async (el) => {
  const [rows, orders] = await Promise.all([
    all(() => sb.from('customers').select('id,first_name,last_name,phone,email,is_active,created_at,referred_by_code').order('created_at', { ascending: false }).order('id')),
    all(() => sb.from('orders').select('customer_id,status,created_at').order('created_at', { ascending: false }).order('id')),
  ]);
  const by = {};
  for (const o of orders) { const x = (by[o.customer_id] ||= { n: 0, done: 0, last: o.created_at }); x.n++; if (o.status === 'completed') x.done++; }
  const at = (c) => by[c.id] || { n: 0, done: 0, last: null };
  const TABS = { all: ['All', () => true], fresh: ['New this week', (c) => new Date(c.created_at) > weekAgo()], never: ['Never booked', (c) => !at(c).n], lost: ['Booked, never delivered', (c) => at(c).n && !at(c).done], repeat: ['Repeat', (c) => at(c).done > 1], blocked: ['Blocked', (c) => !c.is_active] };
  const term = (S.custQ || '').toLowerCase();
  const shown = rows.filter(TABS[S.custTab][1]).filter((c) => !term || [name(c), c.phone, c.email].join(' ').toLowerCase().includes(term));
  el.innerHTML = `
  <div class="toolbar"><div class="tabs">${Object.entries(TABS).map(([k, [l, f]]) => `<button class="tab ${S.custTab === k ? 'on' : ''}" data-t="${k}">${l}<span class="c">${rows.filter(f).length}</span></button>`).join('')}</div>
    <div class="grow"></div>${searchBox('cq', 'Name, phone, email', S.custQ)}<button class="btn" id="ccsv">${ico('down', 15)} Excel</button></div>
  <div class="tbl-wrap">${shown.length ? `<table><thead><tr><th>Customer</th><th>Email</th><th class="right">Booked</th><th class="right">Delivered</th><th>Last booking</th><th>Status</th><th>Joined</th></tr></thead><tbody>
    ${shown.slice(0, 500).map((c) => `<tr class="row" data-c="${c.id}"><td><div class="who"><span class="avatar">${esc(initial(c))}</span><div><b>${esc(name(c))}</b><small>${esc(c.phone || '')}</small></div></div></td>
      <td class="small muted">${esc(c.email || '')}</td><td class="right">${at(c).n}</td><td class="right">${at(c).done}</td><td class="small muted nowrap">${at(c).last ? ago(at(c).last) : 'Not yet'}</td><td>${c.is_active ? chip('ok', 'Active') : chip('no', 'Blocked')}</td><td class="small muted nowrap">${fmtDate(c.created_at)}</td></tr>`).join('')}
  </tbody></table>` : empty('customers', 'No customers here')}</div>${shown.length > 500 ? '<p class="small dim">Showing the first 500. Search to find others.</p>' : ''}`;
  $('#psub').textContent = `${rows.length} customers · ${rows.filter((c) => at(c).n).length} have booked`;
  $$('.tab', el).forEach((b) => (b.onclick = () => { S.custTab = b.dataset.t; PAGES.customers(el).catch(fail); }));
  $('#ccsv').onclick = () => saveCsv('customers', ['Name', 'Phone', 'Email', 'Booked', 'Delivered', 'Last booking', 'Joined', 'Status'], shown.map((c) => [name(c), c.phone, c.email, at(c).n, at(c).done, at(c).last ? istDay(at(c).last) : '', istDay(c.created_at), c.is_active ? 'Active' : 'Blocked']));
  const cq = $('#cq');
  cq.oninput = debounce(() => { S.custQ = cq.value; PAGES.customers(el).then(() => { const n = $('#cq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }).catch(fail); }, 300);
  $$('tr[data-c]', el).forEach((r) => (r.onclick = () => openCustomer(r.dataset.c)));
};
async function openCustomer(id) {
  const body = openDrawer('Customer');
  try {
    const [c, orders, wallet, coins] = await Promise.all([
      q(sb.from('customers').select('*').eq('id', id).single()),
      q(sb.from('orders').select('id,status,created_at,final_fare,estimated_fare,payable_fare').eq('customer_id', id).order('created_at', { ascending: false }).limit(20)),
      q(sb.from('customer_wallet_ledger').select('amount,entry_type,note,created_at').eq('customer_id', id).order('created_at', { ascending: false }).limit(200)),
      q(sb.from('customer_coin_ledger').select('delta,reason,note,created_at').eq('customer_id', id).order('created_at', { ascending: false }).limit(200)),
    ]);
    $('#dtitle').textContent = name(c);
    $('#dhead').innerHTML = (c.is_active ? chip('ok', 'Active') : chip('no', 'Blocked')) + (S.testIds?.has(id) ? ' ' + chip('grey', 'Test account') : '');
    const wb = wallet.reduce((t, r) => t + num(r.amount), 0), cb = coins.reduce((t, r) => t + num(r.delta), 0);
    const spent = orders.filter((o) => o.status === 'completed').reduce((t, o) => t + num(o.payable_fare ?? o.final_fare ?? o.estimated_fare), 0);
    body.innerHTML = `
      <div class="sec"><div class="who"><span class="avatar" style="width:52px;height:52px;font-size:20px">${initial(c)}</span><div><b style="font-size:17px">${esc(name(c))}</b><small><a href="tel:${esc(c.phone)}">${esc(c.phone || '')}</a> · ${esc(c.email || '')}</small></div></div>
        <div class="grid three" style="margin-top:14px">
          <div class="card kpi"><div class="lbl">Bookings</div><div class="val">${num(c.total_rides)}</div></div>
          <div class="card kpi"><div class="lbl">Wallet</div><div class="val">${rupees(wb)}</div></div>
          <div class="card kpi"><div class="lbl">JURTO Coins</div><div class="val">🪙 ${cb}</div></div>
        </div>
        <dl class="kv" style="margin-top:12px"><dt>Spent (recent)</dt><dd>${rupees(spent)}</dd><dt>Joined</dt><dd>${fmtDate(c.created_at)}</dd>${c.referred_by_code ? `<dt>Referred by</dt><dd class="mono">${esc(c.referred_by_code)}</dd>` : ''}</dl>
        <div class="actions" style="margin-top:12px">${c.is_active ? '<button class="btn bad" id="cblock">Block customer</button>' : '<button class="btn good" id="cunblock">Unblock</button>'}${S.advanced ? `<button class="btn" id="ctest">${S.testIds.has(id) ? 'Count in reports again' : 'Mark as test account'}</button>` : ''}</div></div>
      <div class="sec"><h4>Bookings</h4>${orders.length ? orders.map((o) => `<div class="small" style="display:flex;gap:8px;padding:6px 0;border-bottom:1px solid var(--line);cursor:pointer" data-o="${o.id}"><b class="mono">#${shortId(o.id)}</b><span class="muted">${fmtDate(o.created_at)}</span><span style="flex:1"></span>${chip(o.status)}<b>${rupees(o.payable_fare ?? o.final_fare ?? o.estimated_fare)}</b></div>`).join('') : '<span class="muted small">No bookings</span>'}</div>
      <div class="sec"><h4>Wallet & coins</h4>${[...wallet.map((r) => ({ t: r.created_at, l: r.note || r.entry_type, v: rupees2(r.amount), n: num(r.amount) })), ...coins.map((r) => ({ t: r.created_at, l: '🪙 ' + (r.note || r.reason), v: r.delta + ' coins', n: num(r.delta) }))].sort((a, b) => (a.t < b.t ? 1 : -1)).slice(0, 30)
        .map((r) => `<div class="small" style="display:flex;gap:8px;padding:6px 0;border-bottom:1px solid var(--line)"><span class="muted nowrap">${fmtDate(r.t)}</span><span style="flex:1" class="ellipsis">${esc(r.l)}</span><b style="color:${r.n < 0 ? 'var(--red2)' : 'var(--pos)'}">${r.n > 0 ? '+' : ''}${esc(r.v)}</b></div>`).join('') || '<span class="muted small">Nothing yet</span>'}</div>`;
    const upd = async (patch, msg) => { try { await q(sb.from('customers').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)); toast(msg, 'ok'); openCustomer(id); } catch (e) { fail(e); } };
    $('#ctest') && ($('#ctest').onclick = () => toggleTest(id, !S.testIds.has(id)));
    $('#cblock') && ($('#cblock').onclick = async () => (await ask({ title: 'Block this customer?', text: 'They will not be able to place new bookings.', danger: true, ok: 'Block' })) && upd({ is_active: false }, 'Customer blocked'));
    $('#cunblock') && ($('#cunblock').onclick = () => upd({ is_active: true }, 'Customer unblocked'));
    $$('[data-o]', body).forEach((x) => (x.onclick = () => openOrder(x.dataset.o)));
  } catch (e) { body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---------- fleets ---------- */
PAGES.fleets = async (el) => {
  const [rows, drivers] = await Promise.all([
    q(sb.from('fleet_owners').select('*').order('created_at', { ascending: false })),
    q(sb.from('drivers').select('fleet_owner_id').not('fleet_owner_id', 'is', null)),
  ]);
  const cnt = {};
  for (const d of drivers) cnt[d.fleet_owner_id] = (cnt[d.fleet_owner_id] || 0) + 1;
  el.innerHTML = `${stats([
    ['fleets', 'blue', 'Fleet owners', rows.length, ''],
    ['shield', 'green', 'Verified', rows.filter((f) => f.is_active && f.is_verified).length, ''],
    ['file', rows.some((f) => f.is_active && !f.is_verified) ? 'red' : 'grey', 'To verify', rows.filter((f) => f.is_active && !f.is_verified).length, 'check GST and business'],
    ['drivers', 'violet', 'Fleet drivers', drivers.length, 'drivers under a fleet'],
  ])}<div class="tbl-wrap">${rows.length ? `<table><thead><tr><th>Owner</th><th>Business</th><th>GST</th><th class="right">Drivers</th><th>Status</th><th></th></tr></thead><tbody>
    ${rows.map((f) => `<tr><td><div class="who"><span class="avatar">${initial(f)}</span><div><b>${esc(name(f))}</b><small>${esc(f.phone || '')}</small></div></div></td>
      <td>${esc(f.business_name || '—')}<div class="small muted">${esc(f.city || '')}</div></td><td class="mono small">${esc(f.gst_number || '—')}</td><td class="right">${cnt[f.id] || 0}</td>
      <td>${!f.is_active ? chip('no', 'Inactive') : f.is_verified ? chip('ok', 'Verified') : chip('pending', 'To verify')}</td>
      <td class="right">${f.is_active ? (f.is_verified ? `<button class="btn sm" data-f="${f.id}" data-v="0">Unverify</button>` : `<button class="btn sm good" data-f="${f.id}" data-v="1">Verify</button>`) : ''}</td></tr>`).join('')}
  </tbody></table>` : empty('fleets', 'No fleet owners yet')}</div>`;
  $('#psub').textContent = `${rows.length} fleet owners`;
  $$('[data-f]', el).forEach((b) => (b.onclick = async () => {
    try { await q(sb.from('fleet_owners').update({ is_verified: b.dataset.v === '1', updated_at: new Date().toISOString() }).eq('id', b.dataset.f)); toast('Updated', 'ok'); PAGES.fleets(el); } catch (e) { fail(e); }
  }));
};

/* ---------- payouts & dues ---------- */
PAGES.payouts = async (el) => {
  const [reqs, dues, bal] = await Promise.all([
    q(sb.from('payout_requests').select('*, drivers(id,first_name,last_name,phone)').order('created_at', { ascending: false }).limit(300)),
    q(sb.from('driver_dues_payments').select('*, drivers(id,first_name,last_name,phone)').order('created_at', { ascending: false }).limit(100)),
    driverBalances(),
  ]);
  const owe = Object.values(bal).filter((v) => v < 0).reduce((t, v) => t - v, 0);
  const pendingAmt = reqs.filter((r) => r.status === 'pending').reduce((t, r) => t + num(r.amount), 0);
  el.innerHTML = `
  ${stats([
    ['payouts', pendingAmt ? 'red' : 'grey', 'Payouts to send', rupees(pendingAmt), `${reqs.filter((r) => r.status === 'pending').length} requests waiting`],
    ['rupee', owe ? 'amber' : 'grey', 'Drivers owe JURTO', rupees(owe), 'cash commission not yet paid'],
    ['check', 'green', 'Dues paid online', rupees(dues.filter((d) => d.status === 'completed' || d.status === 'paid').reduce((t, d) => t + num(d.amount), 0)), `last ${dues.length} payments`],
    ['bank', 'blue', 'Paid out', rupees(reqs.filter((r) => r.status === 'paid').reduce((t, r) => t + num(r.amount), 0)), `${reqs.filter((r) => r.status === 'paid').length} withdrawals`],
  ])}
  <div class="card" style="margin-top:16px"><div class="ch"><div><h3>Withdrawal requests</h3><div class="cs">Send the money by UPI / bank first, then mark it paid</div></div></div>${reqs.length ? `<div class="tbl-wrap" style="border:0"><table><thead><tr><th>Driver</th><th class="right">Amount</th><th>Send to</th><th>Requested</th><th>Status</th><th></th></tr></thead><tbody>
    ${reqs.map((r) => { const a = r.account_snapshot || {}; return `<tr><td><div class="who" style="cursor:pointer" data-d="${r.drivers?.id}"><span class="avatar">${initial(r.drivers)}</span><div><b>${esc(name(r.drivers))}</b><small>${esc(r.drivers?.phone || '')}</small></div></div></td>
      <td class="right strong">${rupees2(r.amount)}</td>
      <td class="small">${a.upi_id ? 'UPI <b class="mono">' + esc(a.upi_id) + '</b>' : ''}${a.account_number ? `<div>${esc(a.account_holder || '')} · <span class="mono">${esc(a.account_number)}</span> · ${esc(a.ifsc || '')}</div>` : ''}${!a.upi_id && !a.account_number ? '<span class="dim">—</span>' : ''}</td>
      <td class="small muted nowrap">${fmtDate(r.created_at)}</td>
      <td>${r.status === 'pending' ? chip('pending', 'Pending') : r.status === 'paid' ? chip('ok', 'Paid') : chip('no', 'Rejected')}${r.reference ? `<div class="small muted mono">${esc(r.reference)}</div>` : ''}</td>
      <td class="right nowrap">${r.status === 'pending' ? `<button class="btn sm good" data-p="${r.id}" data-s="paid">Mark paid</button> <button class="btn sm bad" data-p="${r.id}" data-s="rejected">Reject</button>` : ''}</td></tr>`; }).join('')}
  </tbody></table></div>` : empty('payouts', 'No withdrawal requests')}</div>
  <div class="card" style="margin-top:16px"><div class="ch"><div><h3>Driver dues payments</h3><div class="cs">Paid online from the driver app</div></div></div>${dues.length ? dues.map((d) => `<div class="small" style="display:flex;gap:10px;padding:8px 0;border-bottom:1px solid var(--line)"><b>${esc(name(d.drivers))}</b><span class="muted">${fmtDate(d.created_at)}</span><span style="flex:1"></span>${chip(d.status === 'completed' || d.status === 'paid' ? 'ok' : d.status === 'failed' ? 'no' : 'grey', d.status)}<b>${rupees2(d.amount)}</b></div>`).join('') : empty('rupee', 'No dues payments yet')}</div>`;
  $$('[data-d]', el).forEach((x) => x.dataset.d && (x.onclick = () => openDriver(x.dataset.d)));
  $$('[data-p]', el).forEach((b) => (b.onclick = async () => {
    const paid = b.dataset.s === 'paid';
    const v = await ask({ title: paid ? 'Mark payout as paid' : 'Reject payout', text: paid ? 'Send the money first (UPI/bank), then save the transfer reference here.' : 'The amount goes back to the driver’s wallet.', danger: !paid, ok: paid ? 'Mark paid' : 'Reject',
      fields: [{ name: 'ref', label: paid ? 'UPI / bank reference' : 'Reason', required: true }] });
    if (!v) return;
    try { await q(sb.rpc('admin_settle_payout', { p_id: b.dataset.p, p_status: b.dataset.s, p_reference: v.ref })); toast(paid ? 'Payout marked paid' : 'Payout rejected', 'ok'); PAGES.payouts(el); } catch (e) { fail(e); }
  }));
};

/* ---------- pricing ---------- */
// Same sum as calculate_order_fare() in the database: a straight line between the two nearest fare points.
function fareAt(pts, km, v) {
  if (!pts.length) return num(v.base_rate) + Math.max(km - num(v.included_km), 0) * num(v.per_km_rate);
  const lo = pts.filter((p) => num(p.km) <= km).pop(), hi = pts.find((p) => num(p.km) > km);
  if (!lo) return num(hi.fare);
  if (hi) return num(lo.fare) + ((num(hi.fare) - num(lo.fare)) * (km - num(lo.km))) / (num(hi.km) - num(lo.km));
  const p = pts[pts.length - 2];
  return p ? num(lo.fare) + ((num(lo.fare) - num(p.fare)) / (num(lo.km) - num(p.km))) * (km - num(lo.km)) : num(lo.fare);
}
PAGES.pricing = async (el) => {
  const [vt, commission, points] = await Promise.all([
    q(sb.from('vehicle_types').select('*').order('base_rate')),
    q(sb.from('app_settings').select('value').eq('key', 'commission').maybeSingle()),
    q(sb.from('vehicle_fare_points').select('vehicle_type_id,km,fare').order('km')),
  ]);
  const defPct = num(commission?.value?.percent ?? 15);
  const card = (v) => {
    const pts = points.filter((p) => p.vehicle_type_id === v.id);
    const own = pts.length ? [] : [['base_rate', 'Base ₹'], ['included_km', 'Km included'], ['per_km_rate', '₹ per km']];
    const cols = [...own, ['free_minutes', 'Free waiting (min)'], ['per_min_rate', 'Waiting ₹ per min'], ['capacity_kg', 'Max kg'], ['commission_percent', `Commission % (blank = ${defPct})`]];
    return `<div class="card" data-v="${v.id}" style="margin-bottom:14px"><div class="ch"><div><h3>${esc(v.type_name)}</h3><div class="cs">Customer pays: ${[5, 10, 20].map((k) => `${k} km ${rupees(fareAt(pts, k, v))}`).join(' · ')}</div></div><label class="switch"><input type="checkbox" name="is_active" ${v.is_active ? 'checked' : ''}> In the app</label></div>
      ${pts.length ? `<div class="sub-h" style="margin-top:0">Fare by distance</div><div class="farebar">${pts.map((p) => `<label>${num(p.km)} km<input class="cell-in" type="number" min="1" step="1" data-km="${p.km}" data-was="${p.fare}" value="${p.fare}"></label>`).join('')}</div><div class="sub-h">Waiting and commission</div>` : ''}
      <div class="farebar">${cols.map(([k, l]) => `<label>${l}<input class="cell-in" type="number" step="0.5" name="${k}" value="${v[k] ?? ''}"></label>`).join('')}</div>
      <div class="actions" style="margin-top:14px"><button class="btn sm primary" data-save="${v.id}">Save ${esc(v.type_name)}</button></div></div>`;
  };
  const on = vt.filter((v) => v.is_active), off = vt.filter((v) => !v.is_active);
  $('#psub').textContent = `${on.length} vehicles in the app`;
  el.innerHTML = `<p class="muted" style="margin:0 0 14px">Between two distances the fare moves up evenly. New fares apply to new bookings only.</p>${on.map(card).join('')}
    ${off.length ? `<details><summary class="muted" style="cursor:pointer;padding:8px 0">Not in the app (${off.length})</summary>${off.map(card).join('')}</details>` : ''}`;
  $$('[data-save]', el).forEach((b) => (b.onclick = async () => {
    const box = b.closest('[data-v]'), id = b.dataset.save, patch = { is_active: $('[name=is_active]', box).checked };
    for (const i of $$('.farebar [name]', box)) patch[i.name] = i.value === '' ? null : Number(i.value);
    const fares = $$('[data-km]', box).map((i) => ({ km: i.dataset.km, was: Number(i.dataset.was), fare: Number(i.value) }));
    if (fares.some((f) => !(f.fare > 0))) return toast('Every distance needs a fare', 'bad');
    if (fares.some((f, i) => i && f.fare < fares[i - 1].fare)) return toast('A longer distance cannot cost less than a shorter one', 'bad');
    const changed = fares.filter((f) => f.fare !== f.was);
    if (changed.length && !(await ask({ title: 'Change customer fares?', text: changed.map((f) => `${num(f.km)} km: ${rupees(f.was)} to <b>${rupees(f.fare)}</b>`).join('<br>') + '<br><br>All new bookings use this at once.', ok: 'Change fares' }))) return;
    try {
      for (const f of changed) await q(sb.from('vehicle_fare_points').update({ fare: f.fare }).eq('vehicle_type_id', id).eq('km', f.km));
      await q(sb.from('vehicle_types').update(patch).eq('id', id));
      toast('Fares saved', 'ok');
      S.vtypeRows = await q(sb.from('vehicle_types').select('*'));
      PAGES.pricing(el);
    } catch (e) { fail(e); }
  }));
};

/* ---------- promos ---------- */
PAGES.promos = async (el) => {
  const rows = await q(sb.from('promo_codes').select('*').order('created_at', { ascending: false }));
  const live = rows.filter((p) => p.is_active && (!p.valid_to || new Date(p.valid_to) > new Date()));
  el.innerHTML = `
  ${stats([
    ['promos', 'blue', 'Promo codes', rows.length, ''],
    ['check', 'green', 'Running now', live.length, 'active and not expired'],
    ['customers', 'violet', 'First booking only', rows.filter((p) => p.first_order_only).length, ''],
    ['xc', 'grey', 'Off or expired', rows.length - live.length, ''],
  ])}
  <div class="toolbar"><div class="grow"></div><button class="btn primary" id="pnew">＋ New promo code</button></div>
  <div class="tbl-wrap">${rows.length ? `<table><thead><tr><th>Code</th><th>Offer</th><th>Rules</th><th>Valid till</th><th>Active</th></tr></thead><tbody>
    ${rows.map((p) => `<tr><td><b class="mono" style="font-size:14px">${esc(p.code)}</b><div class="small muted">${esc(p.description || '')}</div></td>
      <td class="strong">${p.discount_type === 'percent' ? num(p.discount_value) + '% off' + (p.max_discount ? ` (max ${rupees(p.max_discount)})` : '') : rupees(p.discount_value) + ' off'}</td>
      <td class="small muted">${p.min_fare ? 'Min fare ' + rupees(p.min_fare) + '<br>' : ''}${p.first_order_only ? 'First booking only<br>' : ''}${p.per_customer_limit ? p.per_customer_limit + ' per customer' : ''}${p.max_uses ? ' · ' + p.max_uses + ' total' : ''}</td>
      <td class="small">${p.valid_to ? fmtDate(p.valid_to) : '<span class="dim">No end</span>'}</td>
      <td><label class="switch"><input type="checkbox" data-code="${esc(p.code)}" ${p.is_active ? 'checked' : ''}></label></td></tr>`).join('')}
  </tbody></table>` : empty('promos', 'No promo codes')}</div>`;
  $$('[data-code]', el).forEach((c) => (c.onchange = async () => {
    try { await q(sb.from('promo_codes').update({ is_active: c.checked }).eq('code', c.dataset.code)); toast(c.checked ? 'Promo turned on' : 'Promo turned off', 'ok'); } catch (e) { fail(e); c.checked = !c.checked; }
  }));
  $('#pnew').onclick = async () => {
    const v = await ask({ title: 'New promo code', ok: 'Create', fields: [
      { name: 'code', label: 'Code (A–Z, 0–9)', placeholder: 'DIWALI100', required: true },
      { name: 'description', label: 'Shown to customers', placeholder: '₹100 off this Diwali', required: true },
      { name: 'type', label: 'Discount', type: 'select', value: 'flat', options: [['flat', 'Flat ₹ off'], ['percent', '% off']] },
      { name: 'value', label: 'Value (₹ or %)', type: 'number', required: true },
      { name: 'max', label: 'Max discount ₹ (for %)', type: 'number' },
      { name: 'min', label: 'Minimum fare ₹', type: 'number' },
      { name: 'first', label: 'Who can use', type: 'select', value: 'all', options: [['all', 'All customers'], ['first', 'First booking only']] },
      { name: 'per', label: 'Uses per customer', type: 'number', value: '1' },
      { name: 'to', label: 'Valid till (optional)', type: 'date' },
    ] });
    if (!v) return;
    try {
      await q(sb.from('promo_codes').insert({
        code: v.code.toUpperCase().replace(/[^A-Z0-9]/g, ''), description: v.description, discount_type: v.type, discount_value: Number(v.value),
        max_discount: v.max ? Number(v.max) : null, min_fare: v.min ? Number(v.min) : 0, first_order_only: v.first === 'first',
        per_customer_limit: v.per ? Number(v.per) : 1, valid_to: v.to ? new Date(v.to + 'T23:59:59+05:30').toISOString() : null, is_active: true,
      }));
      toast('Promo code created', 'ok');
      PAGES.promos(el);
    } catch (e) { fail(e); }
  };
};

/* ---------- support ---------- */
PAGES.support = async (el) => {
  const rows = await q(sb.from('support_tickets').select('*, customers(id,first_name,last_name,phone)').order('created_at', { ascending: false }).limit(300));
  const open = rows.filter((t) => !['resolved', 'closed'].includes(t.status || 'open'));
  el.innerHTML = `${stats([
    ['support', open.length ? 'red' : 'grey', 'Open', rows.filter((t) => (t.status || 'open') === 'open').length, 'waiting for a reply'],
    ['activity', 'amber', 'In progress', rows.filter((t) => t.status === 'in_progress').length, ''],
    ['check', 'green', 'Resolved', rows.filter((t) => ['resolved', 'closed'].includes(t.status)).length, ''],
    ['customers', 'blue', 'This week', rows.filter((t) => new Date(t.created_at) > weekAgo()).length, 'new tickets'],
  ])}<div class="tbl-wrap">${rows.length ? `<table><thead><tr><th>Customer</th><th>Issue</th><th>Order</th><th>Raised</th><th>Status</th></tr></thead><tbody>
    ${rows.map((t) => `<tr><td><div class="who" style="cursor:pointer" data-c="${t.customers?.id || ''}"><span class="avatar">${initial(t.customers)}</span><div><b>${esc(name(t.customers))}</b><small><a href="tel:${esc(t.customers?.phone)}">${esc(t.customers?.phone || '')}</a></small></div></div></td>
      <td><b>${esc(t.subject || '')}</b><div class="small muted" style="max-width:420px;white-space:pre-wrap">${esc(t.description || '')}</div></td>
      <td>${t.order_id ? `<a href="#" class="mono" data-o="${t.order_id}">#${shortId(t.order_id)}</a>` : '—'}</td>
      <td class="small muted nowrap">${fmtDate(t.created_at)}</td>
      <td><select class="cell-in" data-t="${t.id}">${[['open', 'Open'], ['in_progress', 'In progress'], ['resolved', 'Resolved']].map(([k, l]) => `<option value="${k}" ${(t.status || 'open') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td></tr>`).join('')}
  </tbody></table>` : empty('support', 'No support tickets. Customers raise them from Account → Support.')}</div>`;
  $('#psub').textContent = `${open.length} open`;
  $$('[data-t]', el).forEach((s) => (s.onchange = async () => { try { await q(sb.from('support_tickets').update({ status: s.value }).eq('id', s.dataset.t)); toast('Ticket updated', 'ok'); } catch (e) { fail(e); } }));
  $$('[data-o]', el).forEach((a) => (a.onclick = (e) => { e.preventDefault(); openOrder(a.dataset.o); }));
  $$('[data-c]', el).forEach((a) => a.dataset.c && (a.onclick = () => openCustomer(a.dataset.c)));
};

/* ---------- SOS alerts ---------- */
PAGES.sos = async (el) => {
  if (!S.sosReady) {
    el.innerHTML = `<div class="card">${empty('sos', 'SOS alerts start once the rides update is applied to the database.')}</div>`;
    return;
  }
  const rows = await q(sb.from('sos_events').select('*, orders(id,service,status,pickup_address,dropoff_address,driver_name,driver_phone,vehicle_number,customers(first_name,phone))').order('created_at', { ascending: false }).limit(200));
  const open = rows.filter((r) => !r.resolved_at);
  $('#psub').textContent = open.length ? `${open.length} open` : 'All clear';
  const row = (r) => {
    const o = r.orders || {}, c = o.customers || {};
    const map = r.lat != null ? `<a class="btn sm" target="_blank" rel="noopener" href="https://maps.google.com/?q=${num(r.lat)},${num(r.lng)}">${ico('live', 14)} Map</a>` : '<span class="muted small">no location</span>';
    return `<tr>
      <td class="nowrap">${fmtDate(r.created_at)}</td>
      <td>${r.role === 'driver' ? chip('accepted', 'Driver') : chip('pending', 'Rider')}</td>
      <td><a href="#" data-o="${esc(r.order_id)}"><b class="mono">#${shortId(r.order_id)}</b></a> ${chip(o.status || 'pending')}<div class="small muted ellipsis" style="max-width:260px">${esc(o.pickup_address || '')} → ${esc(o.dropoff_address || '')}</div></td>
      <td class="small">${esc(c.first_name || '—')} ${c.phone ? `<a href="tel:+91${esc(c.phone)}">+91${esc(c.phone)}</a>` : ''}</td>
      <td class="small">${esc(o.driver_name || '—')} ${o.driver_phone ? `<a href="tel:+91${esc(o.driver_phone)}">+91${esc(o.driver_phone)}</a>` : ''} <span class="mono">${esc((o.vehicle_number || '').toUpperCase())}</span></td>
      <td>${map}</td>
      <td>${r.resolved_at ? `${chip('ok', 'Resolved')}<div class="small muted">${esc(r.note || '')}</div>` : `<button class="btn sm good" data-res="${esc(r.id)}">Mark resolved</button>`}</td>
    </tr>`;
  };
  el.innerHTML = `<div class="card"><h3>${ico('sos', 16)} SOS alerts<span class="grow"></span><span class="small muted" style="text-transform:none;letter-spacing:0">Each SOS also goes to your Telegram at once. Call the rider and the driver first.</span></h3>
    ${rows.length ? `<div class="tbl-wrap" style="border:0"><table><thead><tr><th>When</th><th>From</th><th>Trip</th><th>Rider</th><th>Driver</th><th>Where</th><th></th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>` : empty('sos', 'No SOS alerts. Good.')}</div>`;
  $$('[data-o]', el).forEach((a) => (a.onclick = (e) => { e.preventDefault(); openOrder(a.dataset.o); }));
  $$('[data-res]', el).forEach((b) => (b.onclick = async () => {
    const v = await ask({ title: 'Mark SOS resolved', text: 'Write what happened, so the team knows later.', fields: [{ name: 'note', label: 'What happened', placeholder: 'Called rider, all safe…', required: true }], ok: 'Resolved' });
    if (!v) return;
    try {
      await q(sb.from('sos_events').update({ resolved_at: new Date().toISOString(), note: v.note }).eq('id', b.dataset.res));
      toast('SOS marked resolved', 'ok');
      await sosCount();
      sosBadge();
      PAGES.sos(el).catch(fail);
    } catch (e) { fail(e); }
  }));
};

/* ---------- rides switch (Settings) ---------- */
function ridesCard(val) {
  const rides = (S.vtypeRows || []).filter((v) => v.service === 'ride');
  if (!('rides' in val) || !rides.length || (!S.sosReady && val.rides?.enabled !== true)) { // no rides without working SOS alerts
    return `<div class="card" style="margin-bottom:14px"><h3>${ico('drivers', 16)} Rides (bike, auto, cab)</h3><div class="muted small">Rides are off. The switch to turn them on appears here once SOS alerts work in this console.</div></div>`;
  }
  const on = val.rides?.enabled === true;
  return `<div class="card" style="margin-bottom:14px"><h3>${ico('drivers', 16)} Rides (bike, auto, cab)<span class="grow"></span>${on ? chip('ok', 'ON') : chip('grey', 'OFF')}</h3>
    <div class="small muted" style="margin-bottom:10px">${on ? 'Customers can book rides. Drivers get ride requests only on vehicles you gave ride permission (Drivers → open a driver).' : 'Customers see Bike ride, Auto and Cab as “Soon”. Turn on only after the passenger permits, and once customers have the app version with rides.'}</div>
    <div class="small" style="margin-bottom:12px">${rides.map((v) => `<span class="chip grey" style="margin-right:6px">${esc(v.type_name)} · ₹${num(v.base_rate)} + ₹${num(v.per_km_rate)}/km</span>`).join('')} <a href="#/pricing">Change fares</a></div>
    <button class="btn ${on ? 'bad' : 'good'}" id="rides-toggle">${on ? 'Turn rides OFF' : 'Turn rides ON'}</button></div>`;
}
async function toggleRides(val) {
  const on = val.rides?.enabled === true;
  const ok = await ask(on
    ? { title: 'Turn rides off?', text: 'New ride bookings stop at once. Rides already going on are not affected.', danger: true, ok: 'Turn off' }
    : { title: 'Turn rides on?', text: 'Only do this after the passenger aggregator permit is in hand and customers have the app version with rides. Bike, Auto and Cab become bookable right away.', ok: 'Turn on' });
  if (!ok) return;
  try {
    await q(sb.from('app_settings').update({ value: { ...(val.rides || {}), enabled: !on } }).eq('key', 'rides'));
    await q(sb.from('vehicle_types').update({ is_active: !on }).eq('service', 'ride'));
    S.vtypeRows = await q(sb.from('vehicle_types').select('*'));
    toast(on ? 'Rides are OFF' : '✓ Rides are ON', 'ok');
    route();
  } catch (e) { fail(e); }
}

/* ---------- settings ---------- */
const SETTING_FORMS = [
  ['commission', `${ico('bank', 16)} Commission`, [['percent', 'Default commission %', 'JURTO keeps this % of every completed fare (unless the vehicle has its own %).']]],
  ['order_timeout', `${ico('activity', 16)} Order timeout`, [['minutes', 'Minutes to find a driver', 'After this, a pending order is cancelled as "no driver found".']]],
  ['near_alert', `${ico('live', 16)} Driver almost-there alert`, [['meters', 'Distance in metres', 'Customer gets “Driver is almost there” at this distance. 0 turns it off.']]],
  ['coins', `${ico('rupee', 16)} JURTO Coins`, [['earn_per', 'Earn 1 coin per ₹', 'Lower = more coins.'], ['value', '₹ value of 1 coin', ''], ['max_pct', 'Max % of a fare paid by coins', ''], ['min_redeem', 'Minimum coins to use', '']]],
  ['wallet', `${ico('payouts', 16)} Driver wallet`, [['dues_limit', 'Dues limit ₹', 'Drivers who owe more than this cannot go online.'], ['min_withdrawal', 'Minimum withdrawal ₹', '']]],
  ['cancel_fee', `${ico('xc', 16)} Cancellation fee`, [['amount', 'Fee ₹', 'Charged when a customer cancels after the driver has come.']]],
  ['incentive', `${ico('check', 16)} Driver daily bonus`, [['trips', 'Trips in a day', ''], ['bonus', 'Bonus ₹', 'Paid once a driver finishes this many trips in a day.']]],
  ['order_limits', `${ico('orders', 16)} Customer booking limits`, [['max_active', 'Bookings in progress at once', 'A customer cannot book more until one is finished or cancelled. 0 = no limit.'], ['per_day', 'Bookings per day', 'Counted from midnight. 0 = no limit.']]],
  ['referral', `${ico('customers', 16)} Referral`, [['bonus', 'Bonus ₹ for both', 'Added to the wallet after the friend’s first booking.']]],
];
PAGES.settings = async (el) => {
  const rows = await q(sb.from('app_settings').select('key,value').order('key'));
  const val = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  el.innerHTML = `<div class="card" id="sec2" style="margin-bottom:14px"></div>${ridesCard(val)}
  <div class="grid three">${SETTING_FORMS.map(([key, title, fields]) => `<div class="card" data-k="${key}"><h3>${title}</h3>
    ${fields.map(([f, l, hint]) => `<label class="field"><span>${esc(l)}</span><input class="input" type="number" step="any" name="${f}" value="${esc(val[key]?.[f] ?? '')}">${hint ? `<div class="small dim" style="margin-top:4px">${esc(hint)}</div>` : ''}</label>`).join('')}
    <button class="btn primary sm" data-s="${key}">Save</button></div>`).join('')}</div>
  <div class="card" style="margin-top:14px"><h3>All settings (advanced)<span class="grow"></span><select class="cell-in" id="sk" style="width:auto">${rows.map((r) => `<option>${esc(r.key)}</option>`).join('')}</select></h3>
    <textarea class="input" id="sv" style="min-height:260px"></textarea><div class="err" id="serr"></div>
    <div class="actions"><button class="btn primary" id="ssave">Save JSON</button><span class="small muted" style="align-self:center">Home offers, cancel fee, incentives, referral and service area live here. Apps pick up changes without an update.</span></div></div>`;
  securityCard().catch(fail);
  $('#rides-toggle') && ($('#rides-toggle').onclick = () => toggleRides(val));
  const show = () => { $('#sv').value = JSON.stringify(val[$('#sk').value], null, 2); $('#serr').textContent = ''; };
  $('#sk').onchange = show;
  $('#sk').value = 'home_offers' in val ? 'home_offers' : rows[0]?.key || '';
  show();
  $('#ssave').onclick = async () => {
    let parsed;
    try { parsed = JSON.parse($('#sv').value); } catch (e) { return ($('#serr').textContent = 'Not valid JSON: ' + e.message); }
    try { await q(sb.from('app_settings').update({ value: parsed }).eq('key', $('#sk').value)); val[$('#sk').value] = parsed; toast('Saved ' + esc($('#sk').value), 'ok'); } catch (e) { fail(e); }
  };
  $$('[data-s]', el).forEach((b) => (b.onclick = async () => {
    const key = b.dataset.s, card = b.closest('[data-k]');
    const next = { ...(val[key] || {}) };
    for (const i of $$('input', card)) if (i.value !== '') next[i.name] = Number(i.value);
    try { await q(sb.from('app_settings').update({ value: next }).eq('key', key)); val[key] = next; toast('Saved', 'ok'); } catch (e) { fail(e); }
  }));
};

/* ---------------- start ---------------- */
sb.auth.onAuthStateChange((ev) => {
  if (ev === 'SIGNED_OUT') renderLogin();
  if (ev === 'PASSWORD_RECOVERY') setTimeout(() => renderSetPassword(), 0);
});
if (RECOVERY) {
  // opened from the reset-password email: wait for the link's session, then ask for the new password
  sb.auth.getSession().then(({ data: { session } }) => (session ? renderSetPassword() : renderLogin('That email link has expired or was already used. Ask for a new one below.')));
} else {
  if (!location.hash || LINK_ERROR) location.hash = '#/dashboard';
  boot();
}
