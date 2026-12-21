const SUPABASE_URL = 'https://tuldrpsizqhqwfoghfch.supabase.co';
const SUPABASE_KEY = 'sb_publishable_k5l1BVFQvh46lKdG4fW08g_Ph9d-tMp';

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const WEAPONS = ['Vandal','Phantom','Operator','Sheriff','Ghost','Spectre','Bulldog','Guardian','Marshal','Classic','Frenzy','Shorty','Judge','Bucky','Ares','Odin'];
let offset = 0, user = null, tick = null, catalog = null, pickedWeapon = '', pickedSkin = '', pickedIcon = '', skinFilter = 'premium';
const TIERS = {
  '12683d76-48d7-84a3-4e09-6985794f0445': { name: 'Select', rank: 0 },
  '0cebb8be-46d7-c12a-d306-e9907bfc5a25': { name: 'Deluxe', rank: 1 },
  '60bca009-4182-7998-dee7-b8a2558dc369': { name: 'Premium', rank: 2 },
  'e046854e-406c-37f4-6607-19a9ba8426fc': { name: 'Exclusive', rank: 3 },
  '411e4a55-4e59-7757-41f0-86a53f101bb5': { name: 'Ultra', rank: 4 }
};
const now = () => Date.now() + offset;           // server-corrected clock, display only
const fmt = d => new Date(d).toLocaleString();
const themeColor = () => document.documentElement.getAttribute('data-theme') === 'paper' ? '#ece8e1' : '#0a0c0f';
function applyTheme(theme) {
  theme = theme === 'paper' ? 'paper' : 'tactical';
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('theme', theme);
  document.querySelector('meta[name="theme-color"]').setAttribute('content', themeColor());
  document.querySelectorAll('[data-theme-btn]').forEach(b => b.setAttribute('aria-pressed', b.dataset.themeBtn === theme ? 'true' : 'false'));
}
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-theme-btn]');
  if (b) applyTheme(b.dataset.themeBtn);
});
applyTheme(localStorage.getItem('theme'));
const onAdminPage = /\/admin\/?$/i.test(location.pathname);

const swalBase = () => {
  const s = getComputedStyle(document.documentElement);
  return {
    background: s.getPropertyValue('--panel').trim(), color: s.getPropertyValue('--text').trim(),
    confirmButtonColor: s.getPropertyValue('--red').trim(), cancelButtonColor: s.getPropertyValue('--line').trim(),
    customClass: { popup: 'valotto-swal', title: 'valotto-swal-title', confirmButton: 'valotto-swal-confirm', cancelButton: 'valotto-swal-cancel' },
    buttonsStyling: false, heightAuto: false
  };
};
const swal = () => {
  if (typeof Swal === 'undefined') throw new Error('SweetAlert did not load. Hard refresh the page.');
  return Swal;
};
const say = (icon, title, text) => swal().fire({ ...swalBase(), icon, title, text });
const ask = (title, text, confirmText = 'Confirm') => swal().fire({ ...swalBase(), icon: 'question', title, text, showCancelButton: true, confirmButtonText: confirmText, cancelButtonText: 'Cancel' }).then(r => r.isConfirmed);
const askText = async (title, placeholder, value = '') => {
  const r = await swal().fire({ ...swalBase(), title, input: 'text', inputValue: value, inputPlaceholder: placeholder, showCancelButton: true, confirmButtonText: 'Save', cancelButtonText: 'Cancel', inputValidator: v => v && v.trim() ? undefined : 'This is required' });
  return r.isConfirmed ? r.value.trim() : null;
};

// Status is derived from the DB status plus the server clock.
function label(e) {
  if (e.status === 'ACTIVE') return now() < new Date(e.eligible_at) ? 'WAITING PERIOD' : 'CLAIM ELIGIBLE';
  return {REPLACED:'RESET / REPLACED', CLAIM_SUBMITTED:'CLAIM SUBMITTED', WINNER:'WINNER', REJECTED:'REJECTED'}[e.status];
}
const uiIcon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#i-${esc(name)}"></use></svg>`;
const STATUS_ICON = { 'WAITING PERIOD': 'clock', 'CLAIM ELIGIBLE': 'check', 'CLAIM SUBMITTED': 'image', WINNER: 'trophy', REJECTED: 'x', 'RESET / REPLACED': 'refresh' };
const badge = l => `<span class="badge s-${l.split(' ').pop().replace('/','')}">${uiIcon(STATUS_ICON[l] || 'clock')}${l}</span>`;
const hms = ms => { const t = Math.max(0, Math.floor(ms / 1000)), p = n => String(n).padStart(2, '0');
  return `${p(Math.floor(t / 3600))}:${p(Math.floor(t % 3600 / 60))}:${p(t % 60)}`; };
const safeIcon = u => /^https:\/\/media\.valorant-api\.com\//.test(u || '') ? u : '';
const iconImg = (url, alt) => { const src = safeIcon(url); return src ? `<img class="skin-icon" src="${esc(src)}" alt="${esc(alt)}" loading="lazy">` : ''; };
const isDiscordUser = u => !!u && u.is_anonymous !== true && (u.app_metadata?.provider === 'discord' || (u.identities || []).some(i => i.provider === 'discord'));
function discordName(u) {
  const m = u?.user_metadata || {};
  const raw = [m.global_name, m.full_name, m.name, m.preferred_username, m.custom_claims?.global_name]
    .map(s => String(s || '').trim()).find(s => s.length >= 2) || '';
  return raw.slice(0, 40);
}

async function signInDiscord() {
  const { error } = await sb.auth.signInWithOAuth({ provider: 'discord', options: { redirectTo: location.origin + location.pathname } });
  if (error) say('error', 'Discord sign-in failed', error.message);
}
document.addEventListener('click', ev => { if (ev.target.closest('[data-discord]')) signInDiscord(); });

async function init() {
  $('#weapon').innerHTML = WEAPONS.map(w => `<option>${w}</option>`).join('');
  addEventListener('hashchange', route);
  route();                                   // show pages immediately, even if the backend is down
  if (SUPABASE_URL.startsWith('YOUR_')) return setStatus('Setup needed: open app.js and paste your Supabase URL and anon key. Pages show, but nothing can be saved yet.');
  try {
    let { data: { session } } = await sb.auth.getSession();
    if (session?.user?.is_anonymous) { await sb.auth.signOut(); session = null; }
    user = session?.user || null;
    offset = new Date((await sb.rpc('server_now')).data) - Date.now();
    checkAdmin();
    route();                                 // reload the current page now that data is available
  } catch (e) { setStatus('Cannot reach the database: ' + e.message); }
  loadPicker();
}
function setStatus(t) { const s = $('#status'); s.textContent = t; s.hidden = !t; }

function updateNav() {
  $('#nav-rules').hidden = !!localStorage.getItem('agreed');   // rules link disappears once accepted
}
async function checkAdmin() {
  refreshNotifs();
}
function route() {
  clearInterval(tick);
  const v = onAdminPage ? 'admin' : (location.hash.slice(1) || 'home');
  if (!onAdminPage && !localStorage.getItem('agreed') && !['rules', 'profile'].includes(v)) { location.hash = 'rules'; return; }
  updateNav();
  document.querySelectorAll('main > section').forEach(s => s.hidden = s.id !== 'v-' + v);
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + v));
  ({ entry: loadEntry, winners: loadWinners, admin: loadAdmin, enter: loadEnter, profile: loadProfile })[v]?.();
}
function notifKey(e) { return e.id + ':' + label(e); }
async function refreshNotifs() {
  const count = $('#notif-count');
  if (!user || onAdminPage) { count.hidden = true; return []; }
  const { data = [] } = await sb.from('entries').select('*').order('submitted_at', { ascending: false });
  const seen = JSON.parse(localStorage.getItem('notif-seen') || '[]');
  const unread = data.filter(e => !seen.includes(notifKey(e)));
  count.hidden = unread.length === 0;
  count.textContent = String(unread.length);
  return data;
}
$('#notif-btn').onclick = () => { location.href = onAdminPage ? '../#profile' : '#profile'; };
async function loadProfile() {
  const body = $('#profile-body');
  const theme = document.documentElement.getAttribute('data-theme') === 'paper' ? 'paper' : 'tactical';
  const name = isDiscordUser(user) ? discordName(user) : '';
  const avatar = user?.user_metadata?.avatar_url || '';
  const entries = user ? await refreshNotifs() : [];
  const notes = entries.map(e => `<div class="card">${badge(label(e))} <b>${esc(e.skin)}</b> <span class="muted">${fmt(e.submitted_at)}</span></div>`).join('') || '<p class="muted">No ticket updates yet.</p>';
  body.innerHTML = `<div class="panel profile-card">
    ${/^https:\/\/cdn\.discordapp\.com\//.test(avatar) ? `<img class="avatar" src="${esc(avatar)}" alt="">` : ''}
    <p>${name ? 'Signed in as <b>' + esc(name) + '</b>' : 'Not signed in.'}</p>
    ${name ? `<button type="button" class="btn ghost" id="profile-out">${uiIcon('logout')}Sign out</button>` : `<button type="button" class="btn" data-discord>${uiIcon('discord')}Continue with Discord</button>`}
  </div>
  <h2 class="with-icon">${uiIcon('settings')}Settings</h2>
  <div class="panel">
    <p class="muted">Theme</p>
    <div class="theme-switch" role="group" aria-label="Theme">
      <button type="button" data-theme-btn="tactical" aria-pressed="${theme === 'tactical'}">${uiIcon('crosshair')}Tactical</button>
      <button type="button" data-theme-btn="paper" aria-pressed="${theme === 'paper'}">${uiIcon('paper')}Paper</button>
    </div>
  </div>
  <h2 class="with-icon">${uiIcon('bell')}Notifications</h2>
  ${user ? notes : '<p class="muted">Sign in with Discord to see ticket updates.</p>'}`;
  if (user) localStorage.setItem('notif-seen', JSON.stringify(entries.map(notifKey)));
  refreshNotifs();
  $('#profile-out')?.addEventListener('click', async () => {
    if (!await ask('Sign out?', 'You will need Discord to enter again.')) return;
    await sb.auth.signOut(); location.reload();
  });
}

/* ---------- Weapon and skin picker ---------- */
function skinIcon(s) { return s.displayIcon || s.levels?.[0]?.displayIcon || ''; }
function usableSkin(s) {
  const name = s.displayName || '';
  return !!safeIcon(skinIcon(s)) && !name.startsWith('Standard ') && name !== 'Random Favorite Skin';
}
async function loadPicker() {
  try {
    const cached = sessionStorage.getItem('valo-weapons');
    if (cached && cached.includes('contentTierUuid')) catalog = JSON.parse(cached);
    else {
      const res = await fetch('https://valorant-api.com/v1/weapons');
      if (!res.ok) throw new Error('Weapon list unavailable');
      catalog = (await res.json()).data;
      try { sessionStorage.setItem('valo-weapons', JSON.stringify(catalog)); } catch {}
    }
    $('#pick-api').hidden = false;
    $('#pick-fallback').hidden = true;
    $('#skin-fallback').required = false;
    $('#weapon').required = false;
    drawWeapons();
  } catch {
    catalog = null;
    $('#pick-api').hidden = true;
    $('#pick-fallback').hidden = false;
    $('#skin-fallback').required = true;
    $('#skin-fallback').name = 'skin';
    $('#weapon').required = true;
    $('#weapon').name = 'weapon';
    $('#skin-value').removeAttribute('name');
    $('#weapon-value').removeAttribute('name');
  }
}
function drawWeapons() {
  const list = (catalog || []).filter(w => WEAPONS.includes(w.displayName));
  $('#weapon-grid').innerHTML = list.map(w => `<button type="button" class="pick" data-weapon="${esc(w.displayName)}" aria-pressed="${pickedWeapon === w.displayName}">
    <span class="art">${safeIcon(w.displayIcon) ? `<img src="${esc(w.displayIcon)}" alt="" loading="lazy">` : ''}</span>${esc(w.displayName)}</button>`).join('');
}
function tierOf(s) { return TIERS[s.contentTierUuid] || null; }
function tierMatch(s) {
  const tier = tierOf(s);
  if (skinFilter === 'all') return true;
  if (!tier) return false;
  if (skinFilter === 'premium') return tier.rank >= 2;
  if (skinFilter === 'premium-only') return tier.rank === 2;
  return tier.name.toLowerCase() === skinFilter;
}
function drawSkins() {
  const weapon = (catalog || []).find(w => w.displayName === pickedWeapon);
  const q = ($('#skin-search').value || '').toLowerCase();
  const skins = (weapon?.skins || []).filter(usableSkin).filter(tierMatch).filter(s => s.displayName.toLowerCase().includes(q));
  document.querySelectorAll('#tier-filters [data-tier]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tier === skinFilter ? 'true' : 'false'));
  $('#skin-grid').innerHTML = skins.map(s => {
    const icon = skinIcon(s);
    const tier = tierOf(s);
    return `<button type="button" class="pick" data-skin="${esc(s.displayName)}" data-icon="${esc(icon)}" aria-pressed="${pickedSkin === s.displayName}">
      <span class="art"><img src="${esc(icon)}" alt="" loading="lazy"></span>${esc(s.displayName)}${tier ? `<span class="muted">${esc(tier.name)}</span>` : ''}</button>`;
  }).join('') || '<p class="muted">No skins match that filter.</p>';
}
$('#weapon-grid').onclick = ev => {
  const b = ev.target.closest('[data-weapon]'); if (!b) return;
  pickedWeapon = b.dataset.weapon; pickedSkin = ''; pickedIcon = '';
  $('#weapon-value').value = pickedWeapon; $('#skin-value').value = ''; $('#icon-value').value = '';
  drawWeapons();
  $('#skin-pick').hidden = false;
  $('#pick-fallback').hidden = true;
  $('#skin-fallback').required = false;
  $('#skin-fallback').removeAttribute('name');
  $('#skin-value').name = 'skin';
  drawSkins();
};
$('#skin-grid').onclick = ev => {
  const b = ev.target.closest('[data-skin]'); if (!b) return;
  pickedSkin = b.dataset.skin; pickedIcon = b.dataset.icon;
  $('#skin-value').value = pickedSkin; $('#icon-value').value = pickedIcon;
  drawSkins();
};
$('#skin-search').oninput = drawSkins;
$('#tier-filters').onclick = ev => {
  const b = ev.target.closest('[data-tier]'); if (!b) return;
  skinFilter = b.dataset.tier;
  drawSkins();
};

/* ---------- Rules + enter ---------- */
$('#agree-btn').onclick = async () => {
  if (!$('#agree').checked) return say('warning', 'Rules required', 'You must accept the rules to continue.');
  localStorage.setItem('agreed', '1'); updateNav(); location.hash = 'enter';
};
function loadEnter() {
  if (!localStorage.getItem('agreed')) { location.hash = 'rules'; return; }
  $('#enter-note').textContent = 'Submitting a new entry replaces your current request and restarts the 72-hour wait.';
  const signedIn = isDiscordUser(user);
  $('#enter-discord').hidden = signedIn;
  $('#enter-form').hidden = !signedIn;
  const name = signedIn ? discordName(user) : '';
  $('#discord-signed').textContent = name ? 'Signed in as ' + name : '';
}
$('#enter-form').onsubmit = async e => {
  e.preventDefault(); $('#enter-err').textContent = '';
  if (!isDiscordUser(user)) return say('warning', 'Discord required', 'Continue with Discord before submitting a ticket.');
  const f = Object.fromEntries(new FormData(e.target));
  const discord = discordName(user);
  if (discord.length < 2) return say('warning', 'Discord name missing', 'Sign out and continue with Discord again.');
  if (!f.skin || !f.weapon) return say('warning', 'Pick a skin', 'Choose a weapon and a skin first.');
  const ok = await ask('Submit this ticket?', `${f.skin} (${f.weapon}) for ${f.ign}. A new entry replaces your current request and restarts the 72-hour wait.`, 'Submit');
  if (!ok) return;
  const icon = safeIcon(f.icon) || null;
  let { error } = await sb.rpc('submit_request', { p_discord: discord, p_ign: f.ign, p_skin: f.skin, p_weapon: f.weapon, p_icon: icon });
  if (error && /p_icon|could not find the function/i.test(error.message)) {
    ({ error } = await sb.rpc('submit_request', { p_discord: discord, p_ign: f.ign, p_skin: f.skin, p_weapon: f.weapon }));
  }
  if (error) return say('error', 'Could not submit', error.message);
  e.target.reset();
  pickedWeapon = ''; pickedSkin = ''; pickedIcon = '';
  if (catalog) { drawWeapons(); $('#skin-pick').hidden = true; }
  await say('success', 'Ticket submitted', 'Your 72-hour wait has started.');
  location.hash = 'entry';
};

/* ---------- User dashboard ---------- */
function ticketCards(rows, mine) {
  if (!rows.length) return '<p class="muted">No tickets yet.</p>';
  return `<div class="grid">${rows.map(e => `<div class="card${mine.has(e.id) ? ' mine' : ''}">${badge(label(e))}${mine.has(e.id) ? ' <span class="muted">You</span>' : ''}
    ${iconImg(e.skin_icon, e.skin)}<h3>${esc(e.skin)}</h3><p>${esc(e.weapon)}<br>${esc(e.discord)} · ${esc(e.ign)}<br><span class="muted">${fmt(e.submitted_at)}</span></p></div>`).join('')}</div>`;
}
async function loadEntry() {
  const body = $('#entry-body');
  if (!user) {
    const tickets = await sb.from('public_tickets').select('*').order('submitted_at', { ascending: false }).limit(1000);
    const allHtml = tickets.error ? '<p class="err">All tickets will appear after the database update.</p>' : ticketCards(tickets.data || [], new Set());
    return body.innerHTML = `<h2 class="with-icon">${uiIcon('entry')}My entry</h2><p class="muted">Continue with Discord to see your ticket.</p><p class="discord-gate"><button type="button" class="btn" data-discord>${uiIcon('discord')}Continue with Discord</button></p><h2 class="with-icon">${uiIcon('entry')}All tickets</h2>${allHtml}`;
  }
  const [own, tickets] = await Promise.all([
    sb.from('entries').select('*').order('submitted_at', { ascending: false }),
    sb.from('public_tickets').select('*').order('submitted_at', { ascending: false }).limit(1000)
  ]);
  if (own.error) return body.innerHTML = `<p class="err">${esc(own.error.message)}</p>`;
  const data = own.data || [];
  const mine = new Set(data.map(e => e.id));
  const cur = data[0];
  const allHtml = tickets.error
    ? '<p class="err">All tickets will appear after the database update.</p>'
    : ticketCards(tickets.data || [], mine);
  if (!cur) {
    body.innerHTML = `<h2 class="with-icon">${uiIcon('entry')}My entry</h2><p>No entry yet.</p><a class="btn" href="#enter">${uiIcon('enter')}Enter lotto</a><h2 class="with-icon">${uiIcon('entry')}All tickets</h2>${allHtml}`;
    return;
  }
  const render = () => {
    const l = label(cur), waiting = l === 'WAITING PERIOD';
    body.innerHTML = `<h2 class="with-icon">${uiIcon('entry')}My entry</h2><div class="panel">${badge(l)}
      ${iconImg(cur.skin_icon, cur.skin)}
      <dl><dt>Discord</dt><dd>${esc(cur.discord)}</dd><dt>Riot ID</dt><dd>${esc(cur.ign)}</dd>
      <dt>Skin</dt><dd>${esc(cur.skin)} (${esc(cur.weapon)})</dd>
      <dt>Submitted</dt><dd>${fmt(cur.submitted_at)}</dd><dt>Eligible from</dt><dd>${fmt(cur.eligible_at)}</dd></dl>
      ${waiting ? `<p class="muted">Your skin becomes eligible in:</p><div class="countdown" id="cd">${hms(new Date(cur.eligible_at) - now())}</div>
        <p class="muted">If this skin shows up in your shop now, you can't claim it. <a href="#enter" style="color:var(--red)">Replace it</a> with a different skin.</p>`
      : l === 'CLAIM ELIGIBLE' ? `<h2 class="with-icon" style="color:var(--ok)">${uiIcon('check')}You are now eligible to claim!</h2>
        <p class="muted">Your requested skin will remain active until it appears in your shop or you submit a replacement request.</p>
        <form id="claim-form"><label>Screenshot of your VALORANT shop<input type="file" id="proof" accept="image/png,image/jpeg,image/webp" required></label>
        <button class="btn">${uiIcon('upload')}Submit claim</button> <a class="btn ghost" href="#enter">${uiIcon('refresh')}Replace skin</a><p class="err" id="claim-err"></p></form>`
      : l === 'CLAIM SUBMITTED' ? '<p>An admin is reviewing your screenshot.</p>'
      : l === 'WINNER' ? `<h2 class="with-icon" style="color:var(--ok)">${uiIcon('trophy')}You won!</h2>` : `<p>Your claim was rejected. Submit a new entry to try again.</p><a class="btn" href="#enter">${uiIcon('enter')}New entry</a>`}</div>
      <h2 class="with-icon">${uiIcon('entry')}All tickets</h2>${allHtml}`;
    if (waiting) tick = setInterval(() => {
      const ms = new Date(cur.eligible_at) - now();
      if (ms <= 0) { clearInterval(tick); render(); } else $('#cd').textContent = hms(ms);
    }, 1000);
    $('#claim-form')?.addEventListener('submit', async ev => {
      ev.preventDefault(); const file = $('#proof').files[0];
      if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 5e6) return say('warning', 'Check the screenshot', 'Use a PNG, JPG or WebP image under 5 MB.');
      const path = `${user.id}/${cur.id}-${Date.now()}.${file.type.split('/')[1]}`;
      const up = await sb.storage.from('proofs').upload(path, file);
      if (up.error) return say('error', 'Upload failed', up.error.message);
      const r = await sb.rpc('submit_claim', { p_entry: cur.id, p_path: path });
      if (r.error) return say('error', 'Could not submit claim', r.error.message);
      await say('success', 'Claim submitted', 'An admin will review your screenshot.');
      loadEntry();
    });
  };
  render();
}

/* ---------- Public winners ---------- */
async function loadWinners() {
  const { data = [] } = await sb.from('public_winners').select('*').order('announced_at', { ascending: false });
  $('#winners').innerHTML = data.map(w => `<div class="card">${iconImg(w.skin_icon, w.skin)}<h3>${esc(w.ign)}</h3><p>${esc(w.skin)}<br><span class="muted">${esc(w.weapon)} · ${fmt(w.announced_at)}</span></p></div>`).join('') || '<p class="muted">No verified winners yet.</p>';
}

/* ---------- Admin ---------- */
let adminData = [], listNote = '';
async function loadAdmin() {
  const { data: ok } = user ? await sb.rpc('is_admin') : { data: false };
  $('#admin-login').hidden = !!ok; $('#admin-panel').hidden = !ok;
  if (ok) refreshAdmin();
}
$('#admin-form').onsubmit = async e => {
  e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
  const { data, error } = await sb.auth.signInWithPassword(f);
  if (error) return $('#admin-err').textContent = error.message;
  user = data.user; checkAdmin(); loadAdmin();
};
$('#a-out').onclick = async () => {
  if (!await ask('Sign out?', 'You will leave the admin panel.')) return;
  await sb.auth.signOut(); location.reload();
};
async function refreshAdmin() {
  const rpc = await sb.rpc('admin_list_entries');
  if (!rpc.error) {
    listNote = '';
    adminData = typeof rpc.data === 'string' ? JSON.parse(rpc.data) : (rpc.data || []);
    drawAdmin();
    return;
  }
  listNote = 'Past entries stay hidden until you run the database update.';
  const q = await sb.from('entries').select('*').order('submitted_at', { ascending: false }).limit(1000);
  if (q.error) { adminData = []; $('#a-list').innerHTML = `<p class="err">${esc(q.error.message)}</p>`; return; }
  const ids = (q.data || []).map(e => e.id);
  const c = ids.length ? await sb.from('claims').select('*').in('entry_id', ids) : { data: [] };
  const claims = c.data || [];
  adminData = (q.data || []).map(e => ({ ...e, claims: claims.filter(x => x.entry_id === e.id) }));
  drawAdmin();
}
function drawAdmin() {
  const q = $('#a-search').value.toLowerCase(), fl = $('#a-filter').value;
  const counts = {}; adminData.forEach(e => counts[label(e)] = (counts[label(e)] || 0) + 1);
  $('#a-stats').innerHTML = ['WAITING PERIOD','CLAIM ELIGIBLE','CLAIM SUBMITTED','WINNER','REJECTED','RESET / REPLACED'].map(k => `<div>${k}<b>${counts[k] || 0}</b></div>`).join('');
  const cards = adminData.filter(e => (!fl || label(e) === fl) && (e.discord + e.ign).toLowerCase().includes(q)).map(e => `
    <div class="card">${badge(label(e))} <b>${esc(e.skin)}</b> (${esc(e.weapon)})
    ${iconImg(e.skin_icon, e.skin)}
    <dl><dt>Player</dt><dd>${esc(e.discord)} / ${esc(e.ign)}</dd><dt>Submitted</dt><dd>${fmt(e.submitted_at)}</dd><dt>Eligible</dt><dd>${fmt(e.eligible_at)}</dd>
    ${(e.claims || []).map(c => `<dt>Claim</dt><dd>${fmt(c.submitted_at)} ${c.decision ? '· ' + c.decision + ': ' + esc(c.admin_notes || '') : ''}</dd>`).join('')}</dl>
    <div class="row">
      ${(e.claims || []).length ? `<button class="btn sm ghost" data-a="proof" data-id="${e.id}">${uiIcon('eye')}View proof</button>` : ''}
      ${e.status === 'CLAIM_SUBMITTED' ? `<button class="btn sm ok" data-a="approve" data-id="${e.id}">${uiIcon('check')}Approve</button><button class="btn sm" data-a="reject" data-id="${e.id}">${uiIcon('x')}Reject</button>` : ''}
      ${e.status === 'ACTIVE' ? `<button class="btn sm ok" data-a="winner" data-id="${e.id}">${uiIcon('trophy')}Pick winner</button><button class="btn sm ghost" data-a="date" data-id="${e.id}">${uiIcon('calendar')}Adjust eligibility</button>` : ''}</div></div>`).join('') || '<p class="muted">No entries.</p>';
  $('#a-list').innerHTML = (listNote ? `<p class="err">${esc(listNote)}</p>` : '') + cards;
}
$('#a-search').oninput = $('#a-filter').onchange = drawAdmin;
$('#a-list').onclick = async ev => {
  const b = ev.target.closest('button'); if (!b) return;
  const e = adminData.find(x => x.id === b.dataset.id); let r;
  if (b.dataset.a === 'proof') {
    const { data } = await sb.storage.from('proofs').createSignedUrl((e.claims || []).at(-1).proof_path, 120);
    return window.open(data.signedUrl, '_blank', 'noopener');
  }
  if (b.dataset.a === 'winner') {
    if (!await ask('Pick a winner?', `${e.ign} wins ${e.skin}.`, 'Pick winner')) return;
    r = await sb.rpc('admin_pick_winner', { p_entry: e.id });
  }
  if (b.dataset.a === 'approve') {
    if (!await ask('Approve this claim?', `${e.ign} will be marked as a winner.`, 'Approve')) return;
    r = await sb.rpc('admin_review', { p_entry: e.id, p_approve: true, p_notes: null });
  }
  if (b.dataset.a === 'reject') {
    const n = await askText('Reject this claim', 'Reason for rejection');
    if (!n) return;
    r = await sb.rpc('admin_review', { p_entry: e.id, p_approve: false, p_notes: n });
  }
  if (b.dataset.a === 'date') {
    const d = await askText('Adjust eligibility', 'e.g. 2026-12-12 22:00', new Date(e.eligible_at).toISOString().slice(0, 16).replace('T', ' '));
    if (!d) return;
    if (isNaN(new Date(d))) return say('warning', 'Invalid date', 'Use a date and time such as 2026-12-12 22:00.');
    r = await sb.rpc('admin_set_eligible', { p_entry: e.id, p_ts: new Date(d).toISOString() });
  }
  if (r?.error) return say('error', 'Not saved', r.error.message);
  await say('success', 'Saved', 'The ticket has been updated.');
  refreshAdmin();
};

init();
