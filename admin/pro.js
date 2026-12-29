/* JURTO admin, advanced pages: WhatsApp inbox, demand map, activity log, system health, two-step login.
   Loaded before admin.js. Only defines things; the shared helpers ($, q, sb, esc ...) come from admin.js when a page opens.
   Needs migration 20261230_a_admin_advanced. Until that is applied each page says so instead of failing. */
const PRO = {};
const notReady = (el, what) => { el.innerHTML = `<div class="card">${empty('settings', `${what} starts after the database update.`)}</div>`; };
const maybe = (p) => q(p).catch(() => null); // null = the table is not there yet, or not allowed
const last10 = (p) => String(p || '').replace(/\D/g, '').slice(-10);
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
async function loadTestIds() { const r = await maybe(sb.from('test_accounts').select('customer_id')); S.advanced = r !== null; S.testIds = new Set((r || []).map((x) => x.customer_id)); }
const realOnly = (rows) => (S.testIds?.size ? rows.filter((o) => !S.testIds.has(o.customer_id)) : rows);
const hourOf = (ts) => Number(new Date(ts).toLocaleString('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }));
const hourTxt = (h) => (h % 12 || 12) + (h % 24 < 12 ? ' am' : ' pm');

/* ---------- WhatsApp inbox ---------- */
const WINDOW = 24 * 36e5; // Meta allows a typed reply only within 24 hours of the customer's last message
const MSG_KIND = { image: 'Photo', video: 'Video', audio: 'Voice message', document: 'Document', location: 'Location', sticker: 'Sticker', contacts: 'Contact', unsupported: 'Message type WhatsApp does not share. Call the customer' };
const QUICK = [
  ['Greeting', 'Hello, this is JURTO. How can we help you?'],
  ['Ask for details', 'Please send your pickup place, drop place and what you want to send. We will tell you the fare.'],
  ['Book in the app', 'You can book in the JURTO app. Download it here: https://jurto.in/app'],
  ['Will call', 'Thank you. Our team will call you shortly.'],
];
async function waThreads() {
  const [ev, rep, cust] = await Promise.all([
    maybe(sb.from('whatsapp_events').select('id,phone,msg_type,body,event_at,created_at').eq('kind', 'message').order('id', { ascending: false }).limit(1000)),
    maybe(sb.from('whatsapp_replies').select('id,event_id,body,status,error,created_at,wamid').order('id', { ascending: false }).limit(1000)),
    all(() => sb.from('customers').select('id,first_name,last_name,phone').order('id')),
  ]);
  if (!ev || !rep) return null;
  const who = new Map(cust.map((c) => [last10(c.phone), c]));
  const byEvent = new Map(ev.map((e) => [e.id, e])), map = new Map();
  for (const e of ev) {
    const key = e.phone || 'hidden-' + e.id;
    const t = map.get(key) || { key, phone: e.phone, customer: who.get(last10(e.phone)), msgs: [], lastIn: 0, lastId: e.id };
    const at = new Date(e.event_at || e.created_at).getTime();
    t.msgs.push({ me: false, at, text: e.body || '', kind: e.msg_type });
    if (at > t.lastIn) { t.lastIn = at; t.lastId = e.id; }
    map.set(key, t);
  }
  for (const r of rep) {
    const e = byEvent.get(r.event_id), t = e && map.get(e.phone || 'hidden-' + e.id);
    if (t) t.msgs.push({ me: true, at: new Date(r.created_at).getTime(), text: r.body, status: r.status });
  }
  const list = [...map.values()];
  for (const t of list) {
    t.msgs.sort((a, b) => a.at - b.at);
    const real = t.msgs.filter((m) => m.kind !== 'reaction'), last = real[real.length - 1];
    t.last = last || t.msgs[t.msgs.length - 1];
    t.stop = t.msgs.some((m) => !m.me && /^stop( promotions)?$/i.test(m.text.trim()));
    t.waiting = !!last && (!last.me || last.status === 'failed') && !/^stop( promotions)?$/i.test(last.text.trim());
    t.open = Date.now() - t.lastIn < WINDOW;
  }
  return list.sort((a, b) => b.last.at - a.last.at);
}
const waName = (t) => (t.customer && name(t.customer) !== '—' ? name(t.customer) : t.phone ? '+' + t.phone : 'Number hidden');
const waText = (m) => (m.text ? esc(m.text) : `<i>${esc(MSG_KIND[m.kind] || 'Message')}</i>`);
const S_WA = { tab: 'waiting', key: null, q: '' };
PRO.inbox = async (el, quiet) => {
  const list = await waThreads();
  if (S.route !== 'inbox') return;
  if (!list) return notReady(el, 'The WhatsApp inbox');
  const W = S_WA, waiting = list.filter((t) => t.waiting);
  if (!quiet && !waiting.length && W.tab === 'waiting') W.tab = 'all';
  const shown = list.filter((t) => (W.tab === 'all' || t.waiting) && (!W.q || (waName(t) + ' ' + (t.phone || '') + ' ' + t.msgs.map((m) => m.text).join(' ')).toLowerCase().includes(W.q.toLowerCase())));
  const cur = list.find((t) => t.key === W.key) || (innerWidth > 900 ? shown[0] : null);
  W.key = cur?.key || null;
  const typed = $('#wtext')?.value, had = document.activeElement?.id, thread = $('#wmsgs')?.dataset.k;
  $('#psub').textContent = waiting.length ? `${waiting.length} waiting for an answer` : 'Everyone is answered';
  el.innerHTML = `<div class="wa ${cur ? 'open' : ''}">
    <div class="wa-list"><div class="wa-top"><div class="tabs"><button class="tab ${W.tab === 'waiting' ? 'on' : ''}" data-t="waiting">Waiting<span class="c">${waiting.length}</span></button><button class="tab ${W.tab === 'all' ? 'on' : ''}" data-t="all">All<span class="c">${list.length}</span></button></div>${searchBox('wq', 'Name, number or words', W.q)}</div>
      <div class="wa-items">${shown.map((t) => `<button class="wa-item ${t.key === W.key ? 'on' : ''}" data-k="${esc(t.key)}"><span class="avatar">${esc((waName(t).replace('+', '')[0] || 'J').toUpperCase())}</span><span class="wa-m"><b>${esc(waName(t))}</b><small>${t.last.me ? 'You: ' : ''}${waText(t.last)}</small></span><span class="wa-r"><small>${ago(t.last.at)}</small>${t.waiting ? '<i class="wa-dot" title="Waiting"></i>' : ''}</span></button>`).join('') || '<div class="empty small">Nobody is waiting</div>'}</div></div>
    <div class="wa-chat">${cur ? chatHtml(cur) : empty('chat', 'Choose a conversation')}</div></div>`;
  function chatHtml(t) {
    const left = Math.max(0, WINDOW - (Date.now() - t.lastIn)), h = Math.floor(left / 36e5);
    return `<div class="wa-head"><button class="icon-btn wa-back" id="wback" aria-label="Back">${ico('chev', 16)}</button><div class="grow"><b>${esc(waName(t))}</b><small>${t.customer ? '+' + esc(t.phone) + ' · JURTO customer' : t.phone ? 'Not a customer yet' : ''}</small></div>
        ${t.stop ? chip('no', 'No promotions') : ''}${t.open ? chip('ok', h ? `Reply within ${h} h` : 'Reply within 1 h') : chip('grey', 'Reply time over')}
        ${t.customer ? `<button class="btn sm" id="wcust">Customer</button>` : ''}${t.phone ? `<a class="btn sm" href="tel:+${esc(t.phone)}">${ico('phone', 14)} Call</a>` : ''}</div>
      <div class="wa-msgs" id="wmsgs" data-k="${esc(t.key)}">${t.msgs.map((m, i) => `${i === 0 || istDay(m.at) !== istDay(t.msgs[i - 1].at) ? `<div class="wa-day">${new Date(m.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}</div>` : ''}<div class="wa-b ${m.me ? 'me' : ''}">${waText(m)}<small>${fmtTime(m.at)}${m.me ? ' · ' + ({ sent: 'Sent', failed: 'Not sent', unknown: 'Not sure if sent', sending: 'Sending' }[m.status] || '') : ''}</small></div>`).join('')}</div>
      ${t.open && t.phone ? `<div class="wa-quick">${QUICK.map(([l], i) => `<button class="btn sm" data-qk="${i}">${l}</button>`).join('')}</div>
        <form class="wa-form" id="wform"><textarea class="input" id="wtext" rows="1" maxlength="2000" placeholder="Type a reply" aria-label="Reply"></textarea><button class="btn primary" id="wsend">Send</button></form>`
        : `<div class="wa-closed">${t.phone ? 'WhatsApp allows a typed reply only within 24 hours of the customer’s last message. Please call.' : 'This customer hides the number. Reply from Telegram.'}</div>`}`;
  }
  const again = () => PRO.inbox(el, true).catch(fail);
  $$('[data-t]', el).forEach((b) => (b.onclick = () => { W.tab = b.dataset.t; W.key = null; again(); }));
  $$('[data-k].wa-item', el).forEach((b) => (b.onclick = () => { W.key = b.dataset.k; again(); }));
  const wq = $('#wq');
  wq.oninput = debounce(() => { W.q = wq.value; again(); }, 300);
  if (had === 'wq') { wq.focus(); wq.setSelectionRange(99, 99); }
  if (cur) {
    const box = $('#wmsgs'); box.scrollTop = box.scrollHeight;
    $('#wback').onclick = () => { W.key = null; el.querySelector('.wa').classList.remove('open'); };
    $('#wcust') && ($('#wcust').onclick = () => openCustomer(cur.customer.id));
    const ta = $('#wtext');
    if (ta) {
      if (typed && thread === cur.key) ta.value = typed;
      if (had === 'wtext') ta.focus();
      $$('[data-qk]', el).forEach((b) => (b.onclick = () => { ta.value = QUICK[b.dataset.qk][1]; ta.focus(); }));
      ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#wform').requestSubmit(); } };
      $('#wform').onsubmit = async (e) => {
        e.preventDefault();
        const text = ta.value.trim();
        if (!text || $('#wsend').disabled) return;
        $('#wsend').disabled = true;
        const { data, error } = await sb.functions.invoke('admin-whatsapp', { body: { event_id: cur.lastId, text, request_id: uuid() } });
        const code = data?.error || (error && (await error.context?.json?.().catch(() => null))?.error);
        if (!error && data?.status === 'sent') { ta.value = ''; toast('Sent', 'ok'); }
        else if (data?.status === 'unknown' || (error && !code)) toast('Not sure if this was sent. Wait for the customer’s answer before sending again.', 'bad');
        else toast(code === 'window_closed' ? 'Not sent. The 24 hours are over, please call.' : 'Not sent. ' + esc(code ? 'WhatsApp error ' + code : ''), 'bad');
        if ($('#wsend')) $('#wsend').disabled = false;
        again();
      };
    }
  }
  if (!quiet) { const t = setInterval(again, 20000); S.cleanup.push(() => clearInterval(t)); }
};

/* ---------- demand: where and when customers book ---------- */
const S_DM = { days: 90, v: '' };
const NO_AREA = 'Area not known';
const areaOf = (o) => { // the part before the city in a Google address, without codes and districts
  const p = String(o.pickup_address || '').split(',').map((x) => x.trim()).filter((x) => x && !/^(india|tamil nadu.*|chennai|chennai district|[a-z ]+ district|\d{6}|[\w+]*\d[\w+/-]*)$/i.test(x));
  return p[p.length - 1] || NO_AREA;
};
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
PRO.demand = async (el) => {
  const R = S_DM;
  const rows = realOnly(await all(() => sb.from('orders').select('id,status,created_at,pickup_lat,pickup_lng,pickup_address,vehicle_type_id,customer_id,cancellation_reason,estimated_fare').gte('created_at', daysAgo(R.days - 1)).order('created_at', { ascending: false }).order('id'))).filter((o) => !R.v || o.vehicle_type_id === R.v);
  const drivers = (await liveData()).drivers;
  if (S.route !== 'demand') return;
  // one circle per area; a booking with no area name goes into a square of about 1 km
  const cells = new Map();
  for (const o of rows) {
    if (o.pickup_lat == null) continue;
    const a = areaOf(o), k = a === NO_AREA ? num(o.pickup_lat).toFixed(2) + ',' + num(o.pickup_lng).toFixed(2) : a.toLowerCase();
    const c = cells.get(k) || { n: 0, done: 0, nod: 0, la: 0, ln: 0, who: new Set(), names: new Map(), lost: 0 };
    c.n++; c.la += num(o.pickup_lat); c.ln += num(o.pickup_lng); c.who.add(o.customer_id);
    if (o.status === 'completed') c.done++;
    if (o.cancellation_reason === 'no_driver_found') { c.nod++; c.lost += num(o.estimated_fare); }
    c.names.set(a, (c.names.get(a) || 0) + 1);
    cells.set(k, c);
  }
  const list = [...cells.values()].map((c) => ({ ...c, at: [c.la / c.n, c.ln / c.n], name: [...c.names].sort((a, b) => b[1] - a[1])[0][0] })).sort((a, b) => b.n - a.n);
  const grid = DOW.map(() => Array(24).fill(0));
  for (const o of rows) { const d = DOW.indexOf(new Date(o.created_at).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'Asia/Kolkata' })); grid[d][hourOf(o.created_at)]++; }
  const mx = Math.max(1, ...grid.flat());
  const vt = (S.vtypeRows || []).filter((v) => v.is_active && v.service !== 'ride');
  $('#psub').textContent = `${rows.length} bookings, last ${R.days} days`;
  el.innerHTML = `
  <div class="toolbar"><div class="tabs">${[30, 90, 365].map((n) => `<button class="tab ${R.days === n ? 'on' : ''}" data-n="${n}">${n === 365 ? '1 year' : n + ' days'}</button>`).join('')}</div>
    <select class="input" id="dmv" aria-label="Vehicle"><option value="">All vehicles</option>${vt.map((v) => `<option value="${v.id}" ${R.v === v.id ? 'selected' : ''}>${esc(v.type_name)}</option>`).join('')}</select>
    <div class="grow"></div>${S.testIds?.size ? `<span class="small muted">Test accounts left out</span>` : ''}</div>
  <div class="grid two">
    <div class="card"><div class="ch"><div><h3>Where customers book from</h3><div class="cs">A bigger circle means more bookings</div></div>
      <div class="legend2"><span><i style="background:#4F46E5"></i>Bookings</span><span><i style="background:#F59E0B"></i>Half or more got no driver</span><span><i style="background:#059669"></i>Driver online</span></div></div><div class="mapbox" id="dmmap" style="height:430px"></div></div>
    <div class="card"><div class="ch"><div><h3>Busiest areas</h3><div class="cs">Place drivers here first</div></div></div>
      ${list.length ? `<div class="gap-row h ar"><span>Area</span><span>Bookings</span><span>Customers</span><span>No driver</span></div>${list.slice(0, 8).map((c, i) => `<button class="gap-row ar" data-i="${i}"><span class="ellipsis">${esc(c.name)}</span><span>${c.n}</span><span>${c.who.size}</span><span>${c.nod}</span></button>`).join('')}` : '<div class="empty small">No bookings in these dates</div>'}</div>
  </div>
  <div class="card" style="margin-top:16px"><div class="ch"><div><h3>When customers book</h3><div class="cs">Darker means more bookings, India time</div></div></div>
    <div class="heat-w"><div class="heat">${grid.map((r, d) => `<span class="hd">${DOW[d]}</span>${r.map((n, h) => `<i${n && n / mx < .6 ? ' class="lo"' : ''} style="--a:${n ? (.18 + .82 * n / mx).toFixed(2) : 0}" title="${DOW[d]} ${hourTxt(h)}: ${n} booking${n === 1 ? '' : 's'}">${n || ''}</i>`).join('')}`).join('')}<span></span>${Array.from({ length: 24 }, (_, h) => `<span class="hh">${h % 3 ? '' : hourTxt(h)}</span>`).join('')}</div></div></div>`;
  const m = makeMap($('#dmmap'), 11), top = list[0]?.n || 1, marks = [];
  for (const c of list) marks.push(L.circleMarker(c.at, { radius: 9 + 21 * Math.sqrt(c.n / top), color: '#fff', weight: 2, fillColor: c.nod * 2 >= c.n ? '#F59E0B' : '#4F46E5', fillOpacity: .72 }).bindTooltip(`<b>${esc(c.name)}</b><br>${c.n} bookings, ${c.done} delivered, ${c.nod} no driver`).addTo(m));
  for (const l of drivers) L.circleMarker([num(l.latitude), num(l.longitude)], { radius: 7, color: '#fff', weight: 2, fillColor: '#059669', fillOpacity: 1 }).bindTooltip('Driver online: ' + esc(name(l.drivers))).addTo(m);
  if (list.length) m.fitBounds(L.latLngBounds(list.map((c) => c.at)).pad(.15), { maxZoom: 14, animate: false });
  $$('[data-i]', el).forEach((b) => (b.onclick = () => { m.setView(list[b.dataset.i].at, 14, { animate: false }); marks[b.dataset.i].openTooltip(); }));
  $$('[data-n]', el).forEach((b) => (b.onclick = () => { R.days = Number(b.dataset.n); route(); }));
  $('#dmv').onchange = (e) => { R.v = e.target.value; route(); };
};

/* ---------- suggestions on the dashboard, worked out from the bookings with plain rules ---------- */
async function tips(month, types, money) {
  const out = [], n = month.length;
  const none = types.filter((t) => t.orders && !t.drivers), noneIds = new Set(none.map((t) => t.name));
  if (none.length) {
    const lost = month.filter((o) => noneIds.has(S.vtypes[o.vehicle_type_id])).reduce((a, o) => a + num(o.estimated_fare), 0);
    out.push(['drivers', `${none.map((t) => esc(t.name)).join(', ')}: customers booked ${none.reduce((a, t) => a + t.orders, 0)} times and there is no verified driver`, `About ${rupees(lost)} of fares in 30 days. Add drivers, or hide these vehicles in the app until you have them.`, '#/pricing', 'Open vehicles']);
  }
  const top = tally(month, (o) => o.customer_id)[0];
  if (S.advanced && n >= 8 && top && top[1] / n > .4) out.push(['customers', `${top[1]} of ${n} bookings are from one customer`, 'If this is your own test account, mark it as a test account so reports count only real customers.', top[0], 'Open customer']);
  const price = month.filter((o) => /price/i.test(o.cancellation_reason || '')).length;
  if (price >= 3) out.push(['pricing', `${price} customers cancelled because of the price`, 'Compare your fares for short trips with others.', '#/pricing', 'Open pricing']);
  if (n >= 10) {
    const h = Array(24).fill(0); month.forEach((o) => h[hourOf(o.created_at)]++);
    let b = 0, bi = 0; for (let i = 0; i < 24; i++) { const s = h[i] + h[(i + 1) % 24] + h[(i + 2) % 24]; if (s > b) { b = s; bi = i; } }
    if (b / n >= .25) out.push(['activity', `Busiest time: ${hourTxt(bi)} to ${hourTxt((bi + 3) % 24)}`, `${b} of ${n} bookings came then. Ask drivers to be online in these hours.`, '#/demand', 'Open demand']);
  }
  const docs = await maybe(sb.from('driver_documents').select('driver_id,document_type,expiry_date,drivers(first_name,last_name)').eq('status', 'approved').lt('expiry_date', istDay(Date.now() + 30 * DAY)).order('expiry_date').limit(20));
  if (docs?.length) { const d = docs[0], over = d.expiry_date < istDay(Date.now()); out.push(['file', `${docs.length === 1 ? '1 driver document' : docs.length + ' driver documents'} ${over ? 'expired or ending soon' : 'ending within 30 days'}`, `First: ${esc(name(d.drivers))}, ${esc(DOC_LABEL[d.document_type] || d.document_type)}, ${new Date(d.expiry_date + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}.`, 'd:' + d.driver_id, 'Open driver']); }
  return out.slice(0, 4);
}
const tipsHtml = (list) => (list.length ? `<div class="card tips"><div class="ch"><div><h3>Suggestions</h3><div class="cs">Worked out from your last 30 days</div></div></div><div class="list">${list.map(([i, t, s, go, b], n) => `<div><span class="kic g${n % 5}">${ico(i, 17)}</span><div class="grow"><b>${t}</b><small>${s}</small></div>${go[0] === '#' ? `<a class="btn sm" href="${go}">${b}</a>` : `<button class="btn sm" data-tip="${esc(go)}">${b}</button>`}</div>`).join('')}</div></div>` : '');
const wireTips = (el) => $$('[data-tip]', el).forEach((b) => (b.onclick = () => (b.dataset.tip.startsWith('d:') ? openDriver(b.dataset.tip.slice(2)) : openCustomer(b.dataset.tip))));

const FOLLOW = { will_book: 'Will book', no_answer: 'No answer', not_interested: 'Not interested', other: 'Called' };
async function followUp(orderId) {
  const v = await ask({ title: 'What did the customer say?', ok: 'Save', fields: [{ name: 'outcome', label: 'Result', type: 'select', value: 'will_book', options: Object.entries(FOLLOW) }, { name: 'note', label: 'Note (optional)', placeholder: 'Wants a Tata Ace tomorrow at 9' }] });
  if (!v) return false;
  try { await q(sb.from('booking_followups').upsert({ order_id: orderId, outcome: v.outcome, note: v.note || null })); toast('Saved', 'ok'); return true; } catch (e) { fail(e); return false; }
}
async function toggleTest(id, on) {
  try {
    await q(on ? sb.from('test_accounts').insert({ customer_id: id }) : sb.from('test_accounts').delete().eq('customer_id', id));
    on ? S.testIds.add(id) : S.testIds.delete(id);
    toast(on ? 'Marked as a test account. Reports leave it out.' : 'Counted in reports again', 'ok');
    openCustomer(id);
  } catch (e) { fail(e); }
}

/* ---------- activity log ---------- */
const LOG_T = { orders: 'Order', drivers: 'Driver', driver_documents: 'Driver document', vehicles: 'Vehicle', customers: 'Customer', fleet_owners: 'Fleet owner', fleet_owner_documents: 'Fleet document', vehicle_types: 'Vehicle price', vehicle_fare_points: 'Fare table', promo_codes: 'Promo code', app_settings: 'Setting', payout_requests: 'Payout', driver_wallet_ledger: 'Driver wallet', support_tickets: 'Support ticket', sos_events: 'SOS alert', admin_users: 'Admin user', booking_followups: 'Missed booking call', test_accounts: 'Test account' };
const LOG_A = { insert: 'Added', update: 'Changed', delete: 'Deleted' };
const S_LOG = { t: '', days: 30 };
const logVal = (v, k, t) => (v == null ? 'empty' : v === true ? 'yes' : v === false ? 'no' : typeof v === 'object' ? JSON.stringify(v) : k === 'vehicle_type_id' ? S.vtypes[v] || 'vehicle' : /^\d{4}-\d\d-\d\dT/.test(v) ? fmtDate(v) : k === 'status' ? (t === 'orders' && STATUS[v]) || v : k === 'cancellation_reason' ? REASON[v] || v : k === 'outcome' ? FOLLOW[v] || v : String(v));
const HIDE = /^(id|driver_id|customer_id|order_id|fleet_owner_id|assigned_by|created_by|resolved_by|.*_url)$/;
function logLines(r) {
  if (r.table_name === 'app_settings' && r.action === 'update') { // show only the numbers that moved inside the setting
    const [a, b] = r.changes.value || [{}, {}];
    return Object.keys({ ...a, ...b }).filter((k) => JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k])).map((k) => [k, a?.[k], b?.[k]]);
  }
  return Object.entries(r.changes).filter(([k, v]) => !HIDE.test(k) && !(r.action !== 'update' && v[0] == null && v[1] == null)).map(([k, v]) => [k, v[0], v[1]]);
}
PRO.log = async (el) => {
  const R = S_LOG;
  const rows = await maybe(sb.from('admin_log').select('*').gte('created_at', daysAgo(R.days - 1)).order('id', { ascending: false }).limit(500));
  if (S.route !== 'log') return;
  if (!rows) return notReady(el, 'The activity log');
  const shown = rows.filter((r) => !R.t || r.table_name === R.t);
  const target = (r) => (r.table_name === 'orders' || r.table_name === 'booking_followups' ? '#' + shortId(r.row_id) : r.table_name === 'app_settings' || r.table_name === 'promo_codes' ? r.row_id : r.table_name === 'vehicle_fare_points' ? `${S.vtypes[r.row_id.split(' ')[0]] || ''} at ${r.row_id.split(' ')[1]} km` : r.table_name === 'vehicle_types' ? S.vtypes[r.row_id] || '' : '');
  $('#psub').textContent = `${rows.length} changes, last ${R.days} days`;
  const line = ([k, a, b], act, t) => `<div class="lg"><span>${esc(k.replace(/_/g, ' '))}</span>${act === 'update' ? `<s>${esc(logVal(a, k, t))}</s> to ` : ''}<b>${esc(logVal(act === 'delete' ? a : b, k, t))}</b></div>`;
  el.innerHTML = `<div class="toolbar"><div class="tabs">${[7, 30, 365].map((n) => `<button class="tab ${R.days === n ? 'on' : ''}" data-n="${n}">${n === 365 ? '1 year' : n + ' days'}</button>`).join('')}</div>
    <select class="input" id="lt" aria-label="What"><option value="">Everything</option>${tally(rows, (r) => r.table_name).map(([t, n]) => `<option value="${t}" ${R.t === t ? 'selected' : ''}>${LOG_T[t] || t} (${n})</option>`).join('')}</select><div class="grow"></div><span class="small muted">Saved by the database. Nobody can edit it here.</span></div>
  <div class="tbl-wrap logt">${shown.length ? `<table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Change</th></tr></thead><tbody>${shown.map((r) => { const ls = logLines(r); return `<tr ${['orders', 'drivers', 'customers', 'booking_followups'].includes(r.table_name) && r.action !== 'delete' ? `class="row" data-go="${r.table_name}|${r.row_id}"` : ''}>
    <td class="nowrap">${fmtDate(r.created_at)}<div class="small muted">${ago(r.created_at)}</div></td><td><b>${esc(r.admin_name || 'Admin')}</b></td>
    <td><b>${LOG_T[r.table_name] || esc(r.table_name)}</b> ${esc(target(r))}<div class="small muted">${LOG_A[r.action]}</div></td><td>${ls.slice(0, 5).map((l) => line(l, r.action, r.table_name)).join('')}${ls.length > 5 ? `<div class="small muted">and ${ls.length - 5} more</div>` : ''}</td></tr>`; }).join('')}</tbody></table>` : empty('file', 'No changes in these dates')}</div>${rows.length === 500 ? '<p class="small dim">Showing the latest 500.</p>' : ''}`;
  $$('[data-n]', el).forEach((b) => (b.onclick = () => { R.days = Number(b.dataset.n); route(); }));
  $('#lt').onchange = (e) => { R.t = e.target.value; route(); };
  $$('[data-go]', el).forEach((x) => (x.onclick = () => { const [t, id] = x.dataset.go.split('|'); (t === 'drivers' ? openDriver : t === 'customers' ? openCustomer : openOrder)(id); }));
};

/* ---------- system health ---------- */
PRO.health = async (el) => {
  const [al, wa] = await Promise.all([
    maybe(sb.from('health_alerts').select('id,check_key,title,detail,created_at,resolved_at').order('created_at', { ascending: false }).limit(100)),
    maybe(sb.from('whatsapp_events').select('wamid,phone,status,error_code,error_title,created_at').eq('kind', 'status').gte('created_at', daysAgo(29)).order('id', { ascending: false }).limit(1000)),
  ]);
  if (S.route !== 'health') return;
  if (!al || !wa) return notReady(el, 'System health');
  const open = al.filter((a) => !a.resolved_at && !a.check_key.startsWith('test:')), bad = (k) => open.some((a) => a.check_key.startsWith(k));
  const st = new Map(); // one line per message, best state reached
  const rank = { sent: 0, failed: 1, delivered: 2, read: 3 };
  for (const e of wa) { const x = st.get(e.wamid); if (!x || (rank[e.status] ?? 0) > (rank[x.status] ?? 0)) st.set(e.wamid, e); }
  const msgs = [...st.values()], cnt = (f) => msgs.filter(f).length, got = cnt((m) => ['delivered', 'read'].includes(m.status)), failed = msgs.filter((m) => m.status === 'failed');
  const WHY = { 131049: 'Meta held back a promotion to this customer', 130472: 'Customer is in a Meta test group', 131053: 'Picture could not be uploaded', 131026: 'Number is not on WhatsApp', 131047: 'More than 24 hours since the last message' };
  $('#psub').textContent = open.length ? `${open.length} to look at` : 'Everything is working';
  const CHECKS = [['cron:', 'Background jobs', 'Time out old bookings, refunds, reports'], ['net:', 'Server calls', 'Push, refunds and reports reaching the server'], ['push:', 'Phone notifications', 'Going out to customers and drivers'], ['order:stuck', 'Orders moving', 'No booking or trip is stuck'], ['pay:', 'Payments and refunds', 'Completing on time'], ['report:', 'Daily report', 'Reaching your Telegram']];
  el.innerHTML = `<div class="health">${CHECKS.map(([k, t, s]) => `<div class="card"><div><b>${t}</b><small>${s}</small></div>${bad(k) ? chip('pending', 'Look at this') : chip('ok', 'Working')}</div>`).join('')}</div>
  <p class="small muted" style="margin:10px 2px 16px">The database checks these every 15 minutes and also tells you on Telegram.</p>
  <div class="grid two"><div class="card"><div class="ch"><div><h3>Alerts</h3><div class="cs">Newest first</div></div></div>${al.length ? `<div class="list">${al.filter((a) => !a.check_key.startsWith('test:')).slice(0, 12).map((a) => `<div><div class="grow"><b>${esc(a.title)}</b> <span class="muted small">${fmtDate(a.created_at)}</span><small title="${esc(a.detail)}">${esc(a.detail)}</small></div>${a.resolved_at ? chip('grey', 'Fixed in ' + dur(new Date(a.resolved_at) - new Date(a.created_at))) : chip('pending', 'Open')}</div>`).join('')}</div>` : '<div class="empty small">No alerts so far</div>'}</div>
    <div class="card"><div class="ch"><div><h3>WhatsApp messages sent</h3><div class="cs">Last 30 days, login codes included</div></div></div>${msgs.length ? `<div class="flow">${[['Sent', msgs.length, 'var(--g-azure)'], ['Delivered', got, 'var(--g-violet)'], ['Read', cnt((m) => m.status === 'read'), 'var(--g-emerald)'], ['Failed', failed.length, 'var(--g-amber)']].map(([l, n, c]) => `<div class="fr"><span>${l}</span><div class="tr"><div style="width:${(n / msgs.length) * 100}%;background:${c}"></div></div><span><b>${n}</b> <span class="muted small">${Math.round((n / msgs.length) * 100)}%</span></span></div>`).join('')}</div>${failed.length ? `<div class="sub-h">Why messages failed</div>${bars(tally(failed, (m) => WHY[m.error_code] || m.error_title || 'Other'), CH.cancel)}` : ''}` : '<div class="empty small">No messages in 30 days</div>'}</div></div>`;
};
const dur = (ms) => { const m = Math.max(1, Math.round(ms / 6e4)); return m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };

/* ---------- two-step login ---------- */
// true when this session may go on; otherwise the code screen is shown and boot() runs again after it
async function secondStep() {
  if (!sb.auth.mfa) return true;
  const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw new Error(error.message);
  if (data.nextLevel !== 'aal2' || data.currentLevel === 'aal2') return true;
  stopLive();
  $('#app').innerHTML = `<div class="login"><form class="login-card" id="cf"><div class="brand"><div class="logo"><img src="logo.png" alt="" width="38" height="38"></div><div><b>JURTO</b><small>Admin</small></div></div>
    <h1>Enter your code</h1><p>Open your authenticator app and type the 6-digit code for JURTO.</p>
    <label class="field"><span>Code</span><input class="input code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required autofocus></label>
    <div class="err" id="cerr"></div><button class="btn primary block" id="cbtn">Continue</button><p style="margin:16px 0 0;text-align:center"><a href="#" id="cout" class="muted small">Use another account</a></p></form></div>`;
  $('#cout').onclick = async (e) => { e.preventDefault(); await sb.auth.signOut(); renderLogin(); };
  $('#cf').onsubmit = async (e) => {
    e.preventDefault();
    $('#cbtn').disabled = true;
    const { data: f } = await sb.auth.mfa.listFactors();
    const { error: bad } = await sb.auth.mfa.challengeAndVerify({ factorId: f?.totp?.[0]?.id, code: new FormData(e.target).get('code') });
    if (!bad) return boot();
    $('#cbtn').disabled = false;
    $('#cerr').textContent = 'That code did not work. Wait for the next one and try again.';
  };
  return false;
}
async function securityCard() {
  const box = $('#sec2');
  if (!box) return;
  if (!S.advanced || !sb.auth.mfa) { box.innerHTML = `<h3>${ico('shield', 16)} Two-step login</h3><div class="muted small">Starts after the database update.</div>`; return; }
  const { data } = await sb.auth.mfa.listFactors();
  const on = data?.totp?.find((f) => f.status === 'verified');
  box.innerHTML = `<h3>${ico('shield', 16)} Two-step login<span class="grow"></span>${on ? chip('ok', 'ON') : chip('pending', 'OFF')}</h3>
    <div class="small muted" style="margin-bottom:12px">${on ? 'Signing in needs your password and a code from your authenticator app.' : 'Even if someone learns your password, they cannot open this panel without the code on your phone. Free, works with Google Authenticator.'}</div>
    <button class="btn ${on ? 'bad' : 'primary'} sm" id="mfa">${on ? 'Turn off' : 'Turn on'}</button>`;
  $('#mfa').onclick = async () => {
    try {
      if (on) {
        if (!await ask({ title: 'Turn off two-step login?', text: 'Only your password will protect the admin panel.', ok: 'Turn off', danger: true })) return;
        await q(sb.auth.mfa.unenroll({ factorId: on.id }));
        toast('Two-step login is off', 'ok');
        return securityCard();
      }
      for (const f of data?.all || []) if (f.status !== 'verified') await sb.auth.mfa.unenroll({ factorId: f.id }); // left over from a setup that was not finished
      const n = await q(sb.auth.mfa.enroll({ factorType: 'totp', issuer: 'JURTO Admin', friendlyName: 'Phone ' + Date.now() }));
      const v = await ask({ title: 'Turn on two-step login', ok: 'Turn on', text: `1. Open Google Authenticator on your phone and scan this.<br>2. Type the 6-digit code it shows.<img class="qr" alt="QR code for the authenticator app" src="${esc(n.totp.qr_code)}"><span class="small muted">Cannot scan? Type this key in the app: <b class="mono" style="word-break:break-all">${esc(n.totp.secret)}</b></span>`, fields: [{ name: 'code', label: '6-digit code', required: true }] });
      const { error } = v ? await sb.auth.mfa.challengeAndVerify({ factorId: n.id, code: v.code.replace(/\D/g, '') }) : { error: { message: '' } };
      if (error) { await sb.auth.mfa.unenroll({ factorId: n.id }); if (v) toast('That code did not work. Please try again.', 'bad'); return securityCard(); }
      toast('Two-step login is on', 'ok');
      securityCard();
    } catch (e) { fail(e); }
  };
}
