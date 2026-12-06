// שירות לקוחות: ההודעות נשמרות ב-Supabase (עם RLS), המנהל מקבל התראה בוואטסאפ ועונה מתוך האפליקציה
const SUP = (() => {
  let msgs = [], admin = false, timer = 0;
  const T = m => Date.parse(m.created_at), byT = (a, b) => T(a) - T(b);
  const seenKey = () => 'mf-sup-' + user.id;
  const seen = () => { try { return JSON.parse(localStorage.getItem(seenKey()) || '{}'); } catch { return {}; } };
  const markSeen = (key, list) => { if (!list.length) return; try { const s = seen(); s[key] = Math.max(...list.map(T)); localStorage.setItem(seenKey(), JSON.stringify(s)); } catch {} };
  const mine = () => msgs.filter(m => m.user_id === user.id).sort(byT);
  const threads = () => {
    const g = new Map(); msgs.forEach(m => { if (!g.has(m.user_id)) g.set(m.user_id, []); g.get(m.user_id).push(m); });
    return [...g.entries()].map(([uid, l]) => { l.sort(byT); const c = [...l].reverse().find(m => !m.from_admin) || l[l.length - 1]; return { uid, list: l, last: l[l.length - 1], name: c.user_name || c.user_email || 'לקוח', email: c.user_email }; }).sort((a, b) => T(b.last) - T(a.last));
  };
  const hhmm = m => new Date(m.created_at).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
  function bubbles(list, isMe) {
    let out = '', day = '';
    list.forEach(m => { const d = C.iso(new Date(m.created_at)); if (d !== day) { out += `<div class="sepday">${dayLabel(d)}</div>`; day = d; } out += `<div class="bub ${isMe(m) ? 'me' : 'them'}">${esc(m.body)}<small>${hhmm(m)}</small></div>`; });
    return out;
  }
  const unread = () => { const s = seen(); return admin ? threads().filter(t => !t.last.from_admin && T(t.last) > (s[t.uid] || 0)).length : mine().filter(m => m.from_admin && T(m) > (s.me || 0)).length; };
  async function refresh() {
    const q = sb.from('support_messages').select('*');
    msgs = admin ? ok(await q.order('created_at', { ascending: false }).limit(500)) : ok(await q.eq('user_id', user.id).order('created_at', { ascending: true }).limit(200));
  }
  function badge() {
    const h = $('.hbtn'); if (!h) return; h.querySelector('.badge')?.remove();
    const n = unread(); if (n) h.insertAdjacentHTML('beforeend', `<i class="badge">${n}</i>`);
  }
  function currentList() { const [v, id] = route(); return v === 'support' ? mine() : v === 'inbox' && id ? msgs.filter(m => m.user_id === id).sort(byT) : null; }
  function draw(stick) {
    const [v, id] = route(), el = $('#thread'); if (!el) return badge();
    const list = currentList(); if (!list) return badge();
    const near = innerHeight + scrollY >= document.body.scrollHeight - 160;
    el.innerHTML = v === 'support' ? (list.length ? bubbles(list, m => !m.from_admin) : `<div class="bub them">שלום ${esc(db.profile.name || '')}! איך אפשר לעזור?<small>הודעה אוטומטית</small></div>`) + '' : bubbles(list, m => m.from_admin);
    markSeen(v === 'support' ? 'me' : id, list); badge();
    if (stick || near) scrollTo(0, document.body.scrollHeight);
  }
  async function send(text, uid, asAdmin) {
    const row = ok(await sb.from('support_messages').insert({ user_id: uid, from_admin: asAdmin, body: text, user_name: asAdmin ? '' : (db.profile.name || '') }).select().single());
    msgs.push(row); draw(true);
    if (!asAdmin) sb.functions.invoke('support-notify', { body: { id: row.id } }).then(r => r.error && console.warn('support-notify', r.error)).catch(e => console.warn('support-notify', e));
  }
  function wire(uid, asAdmin) {
    const form = $('#sup'); if (!form) return;
    form.onsubmit = guard(async e => { e.preventDefault(); const t = form.elements.q.value.trim(); if (!t) return; form.elements.q.value = ''; await send(t, uid, asAdmin); });
  }
  const form = () => `<form id="sup"><input name="q" placeholder="כתבו הודעה…" autocomplete="off" required maxlength="1000"><button class="btn" aria-label="שליחה">${svg(ICON.send)}</button></form>`;
  return {
    isAdmin: () => admin, unread,
    async init() {
      try { admin = ok(await sb.from('admins').select('user_id').eq('user_id', user.id)).length > 0; await refresh(); }
      catch (e) { console.warn('support unavailable', e.message); admin = false; msgs = []; }
      clearInterval(timer);
      timer = setInterval(async () => { if (document.hidden || !user) return; try { const n = msgs.length; await refresh(); if (msgs.length !== n) draw(false); else badge(); } catch {} }, 20000);
    },
    reset() { clearInterval(timer); msgs = []; admin = false; },
    supportView() {
      return `<h2>שירות לקוחות</h2><section class="card supcard"><span class="av">${svg(ICON.headset)}</span><div class="mid"><b>צוות MY FINANCE</b><small><i class="dot"></i>עונים בדרך כלל תוך שעות ספורות</small></div></section><div id="thread" class="thread"></div><p class="fine">ההודעות מועברות לצוות התמיכה. אין לשלוח סיסמאות, מספרי אשראי או פרטי בנק.</p>${form()}`;
    },
    mount() { wire(user.id, false); draw(true); },
    inboxView(uid) {
      if (!admin) return '<p class="empty">אין הרשאה</p>';
      if (!uid) { const s = seen(), th = threads(); return `<h2>הודעות לקוחות</h2>${card('', th.length ? th.map(t => `<a class="conv" href="#inbox/${t.uid}"><span class="av">${esc([...t.name][0] || '•')}</span><div class="mid"><b>${esc(t.name)}</b><small>${esc((t.last.from_admin ? 'את/ה: ' : '') + t.last.body.slice(0, 60))}</small></div><div class="amt"><small>${hhmm(t.last)}</small>${!t.last.from_admin && T(t.last) > (s[t.uid] || 0) ? '<i class="dot2"></i>' : ''}</div></a>`).join('') : '<p class="empty">אין הודעות עדיין</p>')}`; }
      const t = threads().find(t => t.uid === uid);
      return `<a class="back" href="#inbox">‹ כל השיחות</a><h2>${esc(t?.name || 'לקוח')}</h2><small>${esc(t?.email || '')}</small><div id="thread" class="thread"></div>${form()}`;
    },
    mountInbox(uid) { if (!admin || !uid) return; wire(uid, true); draw(true); },
  };
})();

VIEWS.support = () => SUP.supportView();
VIEWS.inbox = id => SUP.inboxView(id);
