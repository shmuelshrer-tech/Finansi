const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const C = window.Core;
const TABLES = ['categories', 'workplaces', 'shifts', 'incomes', 'recurring', 'expenses', 'goals', 'goal_entries', 'debts', 'debt_entries', 'screens', 'changes'];
let sb, user, db, recovering = false, filter = { from: '', to: '', q: '' }, lastKey = '', lastNums = [];
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const money = n => `<bdi data-n="${Number(n)}">${esc(db.profile.currency)}${Number(n).toLocaleString('he-IL', { maximumFractionDigits: 2 })}</bdi>`;
const dmy = d => d ? d.split('-').reverse().join('/') : '';
const FREQ = { once: 'חד פעמי', weekly: 'שבועי', monthly: 'חודשי', bimonthly: 'דו חודשי', yearly: 'שנתי' };
const METHODS = ['מזומן', 'אשראי', 'העברה בנקאית', 'ביט / פייבוקס', "צ'ק", 'אחר'];
const DEF_CATS = { expense: ['מזון', 'קניות', 'תחבורה', 'דלק', 'חשבונות', 'בריאות', 'בילויים', 'ביגוד', 'בית', 'אחר'], income: ['משכורת', 'מתנה', 'עבודה מזדמנת', 'מזומן', 'העברה', 'עסק', 'אחר'] };
const cats = k => db.categories.filter(c => c.kind === k).map(c => c.name);

// ---------- הגדרות טפסים: רכיב אחד לכל הישויות ----------
const f = (key, label, type = 'text', extra = {}) => ({ key, label, type, ...extra });
const FORMS = {
  incomes: { title: 'הכנסה', fields: () => [f('amount', 'סכום', 'number'), f('date', 'תאריך', 'date'), f('source', 'מקור'), f('category', 'קטגוריה', 'select', { options: cats('income') }), f('method', 'אמצעי תשלום', 'select', { options: METHODS }), f('notes', 'הערות', 'text', { opt: 1 })] },
  expenses: { title: 'הוצאה', fields: () => [f('amount', 'סכום', 'number'), f('date', 'תאריך', 'date'), f('category', 'קטגוריה', 'select', { options: cats('expense') }), f('method', 'אמצעי תשלום', 'select', { options: METHODS }), f('notes', 'הערות', 'text', { opt: 1 })] },
  shifts: { title: 'משמרת', fields: () => [f('workplace_id', 'מקום עבודה', 'select', { options: [['', 'ללא'], ...db.workplaces.map(w => [w.id, w.name])], opt: 1 }), f('date', 'תאריך', 'date'), f('start_time', 'שעת התחלה', 'time'), f('end_time', 'שעת סיום', 'time'), f('break_minutes', 'הפסקה (דקות)', 'number', { def: 0 }), f('hourly_rate', 'תעריף שעתי', 'number', { def: db.profile.hourly_rate }), f('paid', 'השכר שולם', 'check'), f('paid_date', 'תאריך תשלום', 'date', { opt: 1, def: '' }), f('notes', 'הערות', 'text', { opt: 1 })] },
  workplaces: { title: 'מקום עבודה', fields: () => [f('name', 'שם'), f('hourly_rate', 'תעריף שעתי', 'number', { def: db.profile.hourly_rate })] },
  recurring: { title: 'תשלום קבוע', fields: () => [f('name', 'שם (חשבון, מנוי, התחייבות)'), f('amount', 'סכום', 'number'), f('category', 'קטגוריה', 'select', { options: cats('expense') }), f('frequency', 'תדירות', 'select', { options: Object.entries(FREQ), def: 'monthly' }), f('next_date', 'תאריך התשלום הבא', 'date'), f('active', 'פעיל', 'check', { def: true }), f('notes', 'הערות', 'text', { opt: 1 })] },
  goals: { title: 'יעד חיסכון', fields: () => [f('name', 'שם היעד'), f('target', 'סכום יעד', 'number')] },
  goal_entries: { title: 'פעולת חיסכון', fields: () => [f('amount', 'סכום (שלילי = משיכה)', 'number', { signed: 1 }), f('date', 'תאריך', 'date'), f('notes', 'הערות', 'text', { opt: 1 })] },
  debts: { title: 'חוב / הלוואה', fields: () => [f('name', 'שם'), f('principal', 'סכום מקורי', 'number'), f('monthly_payment', 'החזר חודשי', 'number', { def: 0 }), f('due_date', 'מועד פירעון', 'date', { opt: 1, def: '' }), f('notes', 'הערות', 'text', { opt: 1 })] },
  debt_entries: { title: 'החזר', fields: () => [f('amount', 'סכום ההחזר', 'number'), f('date', 'תאריך', 'date'), f('notes', 'הערות', 'text', { opt: 1 })] },
  categories: { title: 'קטגוריה', fields: () => [f('kind', 'סוג', 'select', { options: [['expense', 'הוצאה'], ['income', 'הכנסה']] }), f('name', 'שם')] },
};

// ---------- נתונים ----------
const keyOf = t => t === 'profiles' ? 'user_id' : 'id';
const ok = r => { if (r.error) throw r.error; return r.data; };
async function fetchAll(t) {
  let rows = [], from = 0;
  for (;;) { const d = ok(await sb.from(t).select('*').order(keyOf(t)).range(from, from + 999)); rows = rows.concat(d); if (d.length < 1000) return rows; from += 1000; }
}
async function load() {
  const res = await Promise.all(['profiles', ...TABLES].map(fetchAll));
  db = {}; TABLES.forEach((t, i) => db[t] = res[i + 1]);
  db.profile = res[0][0];
  if (!db.profile) {
    db.profile = ok(await sb.from('profiles').insert({ name: user.user_metadata?.name || '' }).select().single());
    db.categories = ok(await sb.from('categories').insert(Object.entries(DEF_CATS).flatMap(([kind, l]) => l.map(name => ({ kind, name })))).select());
  }
}
const list = t => t === 'profiles' ? [db.profile] : db[t];
function put(t, row) {
  if (t === 'profiles') return void (db.profile = row);
  const i = db[t].findIndex(x => x.id === row.id); i < 0 ? db[t].push(row) : db[t][i] = row;
}
async function insert(t, data) { const row = ok(await sb.from(t).insert(data).select().single()); put(t, row); return row; }
async function update(t, id, data) { const row = ok(await sb.from(t).update(data).eq(keyOf(t), id).select().single()); put(t, row); return row; }
async function remove(t, id) {
  ok(await sb.from(t).delete().eq('id', id));
  db[t] = db[t].filter(x => x.id !== id);
  if (t === 'goals') db.goal_entries = db.goal_entries.filter(e => e.goal_id !== id);
  if (t === 'debts') db.debt_entries = db.debt_entries.filter(e => e.debt_id !== id);
  if (t === 'workplaces') db.shifts.forEach(s => { if (s.workplace_id === id) s.workplace_id = null; });
  if (t === 'recurring') db.expenses.forEach(s => { if (s.recurring_id === id) s.recurring_id = null; });
}

// ---------- UI בסיסי ----------
function toast(msg, bad) { const t = $('#toast'); t.textContent = msg; t.className = 'show' + (bad ? ' bad' : ''); clearTimeout(t._h); t._h = setTimeout(() => t.className = '', 3500); }
const HE_ERR = [[/Invalid login/i, 'אימייל או סיסמה שגויים'], [/Email not confirmed/i, 'יש לאמת את האימייל לפני ההתחברות'], [/already registered/i, 'כתובת זו כבר רשומה'], [/rate_limit/i, 'הגעת למגבלת ההודעות היומית. נסו שוב מחר'], [/rate limit/i, 'נשלחו יותר מדי בקשות. נסו שוב מאוחר יותר'], [/at least 6|weak/i, 'הסיסמה חלשה או קצרה מדי'], [/fetch|network/i, 'בעיית תקשורת. בדקו את החיבור']];
const heErr = e => (HE_ERR.find(([r]) => r.test(e.message)) || [0, 'שגיאה: ' + e.message])[1];
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { console.error(e); toast(heErr(e), true); } };
function sheet(html) { const m = $('#modal'); m.innerHTML = `<div class="sheet"><button class="x" data-act="close" aria-label="סגירה">✕</button>${html}</div>`; m.hidden = false; }
const closeSheet = () => { $('#modal').hidden = true; $('#modal').innerHTML = ''; };

function fieldHtml(x, v) {
  if (x.type === 'check') return `<label class="check"><input type="checkbox" name="${x.key}" ${v ? 'checked' : ''}> ${x.label}</label>`;
  let input;
  if (x.type === 'select') {
    let o = x.options.map(o => Array.isArray(o) ? o : [o, o]);
    if (v && !o.some(p => p[0] === v)) o.push([v, v]);
    input = `<select name="${x.key}">${o.map(([k, l]) => `<option value="${esc(k)}" ${k === (v ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  } else input = `<input name="${x.key}" type="${x.type}" value="${esc(x.type === 'time' ? String(v ?? '').slice(0, 5) : v ?? '')}" ${x.type === 'number' ? `step="0.01" inputmode="decimal" ${x.signed ? '' : 'min="0"'}` : ''} ${x.opt ? '' : 'required'}>`;
  return `<label>${x.label}${input}</label>`;
}
function openForm(t, id, preset = {}) {
  const def = FORMS[t], row = id ? db[t].find(r => r.id === id) : null;
  const fields = def.fields();
  sheet(`<h2>${row ? 'עריכת' : 'הוספת'} ${def.title}</h2><form id="entity">${fields.map(x => fieldHtml(x, row ? row[x.key] : preset[x.key] ?? x.def ?? (x.type === 'date' ? C.today() : ''))).join('')}<button class="btn">שמירה</button></form>`);
  const form = $('#entity');
  if (t === 'shifts') form.workplace_id.onchange = () => { const w = db.workplaces.find(w => w.id === form.workplace_id.value); if (w) form.hourly_rate.value = w.hourly_rate; };
  form.onsubmit = guard(async ev => {
    ev.preventDefault(); const btn = $('button.btn', form); btn.disabled = true;
    try {
      const data = { ...(row ? {} : preset) };
      fields.forEach(x => { const el = form.elements[x.key]; data[x.key] = x.type === 'check' ? el.checked : x.type === 'number' ? Number(el.value || 0) : el.value; });
      for (const k of ['workplace_id', 'paid_date', 'due_date']) if (data[k] === '') data[k] = null;
      if (t === 'shifts') data.paid_date = data.paid ? data.paid_date || C.today() : null;
      if (t === 'recurring') data.anchor_day = Number(data.next_date.slice(8));
      if (t === 'goal_entries' && data.amount < 0 && C.goalSaved(db, preset.goal_id || row.goal_id) - (row ? Number(row.amount) : 0) + data.amount < 0) throw new Error('אי אפשר למשוך יותר ממה שנחסך');
      const pid = preset.goal_id || preset.debt_id || row?.goal_id || row?.debt_id;
      const was = t === 'goal_entries' ? C.goalSaved(db, pid) : t === 'debt_entries' ? C.debtLeft(db, db.debts.find(d => d.id === pid)) : 0;
      row ? await update(t, row.id, data) : await insert(t, data);
      const gd = t === 'goal_entries' && data.amount > 0 && db.goals.find(g => g.id === pid), dd = t === 'debt_entries' && db.debts.find(d => d.id === pid);
      if ((gd && was < Number(gd.target) && C.goalSaved(db, pid) >= Number(gd.target)) || (dd && was > 0 && C.debtLeft(db, dd) <= 0)) setTimeout(confetti, 300);
      closeSheet(); render(); toast('נשמר ✓');
    } finally { btn.disabled = false; }
  });
}

// ---------- רכיבי תצוגה ----------
const stat = (label, val, cls = '', icon) => `<div class="stat ${cls}">${icon ? `<i>${svg(ICON[icon])}</i>` : ''}<span>${label}</span><b>${val}</b></div>`;
const act = (t, label, icon, preset) => `<button class="act" data-act="add" data-t="${t}" ${preset ? `data-preset="${esc(JSON.stringify(preset))}"` : ''}><i>${svg(ICON[icon])}</i>${label}</button>`;
const card = (title, body, action = '') => `<section class="card"><header><h3>${title}</h3>${action}</header>${body}</section>`;
const addBtn = (t, label = '+ הוספה', preset) => `<button class="mini" data-act="add" data-t="${t}" ${preset ? `data-preset="${esc(JSON.stringify(preset))}"` : ''}>${label}</button>`;
const empty = '<p class="empty">אין עדיין נתונים</p>';
const rowHtml = (t, r, title, sub, amount, extra = '', ic = '', tone = '') => `<li>${ic ? av(ic, tone) : ''}<div class="mid"><b>${esc(title)}</b><small>${esc(sub)}</small></div><div class="amt">${amount}<span>${extra}<button class="icon" data-act="edit" data-t="${t}" data-id="${r.id}" aria-label="עריכה">${svg(ICON.edit)}</button><button class="icon" data-act="del" data-t="${t}" data-id="${r.id}" aria-label="מחיקה">${svg(ICON.trash)}</button></span></div></li>`;
const ul = items => items.length ? `<ul class="rows">${items.join('')}</ul>` : empty;
const progress = (part, whole) => { const p = whole > 0 ? Math.max(0, Math.round(part / whole * 100)) : 0; return `<div class="bar"><i style="width:${Math.min(100, p)}%"></i></div><small>${p}%</small>`; };
const byDate = a => [...a].sort((x, y) => y.date.localeCompare(x.date) || String(y.created_at).localeCompare(String(x.created_at)));
const match = r => !filter.q || JSON.stringify(Object.values(r)).includes(filter.q);
const filtered = a => byDate(C.inRange(a, filter.from, filter.to).filter(match));
const filterBar = search => `<div class="filters"><label>מתאריך<input type="date" data-f="from" value="${filter.from}"></label><label>עד תאריך<input type="date" data-f="to" value="${filter.to}"></label>${search ? `<input type="search" data-f="q" placeholder="חיפוש (Enter)" value="${esc(filter.q)}">` : ''}</div>`;
const incRow = r => rowHtml('incomes', r, r.source || r.category, [dmy(r.date), r.category, r.method, r.notes].filter(Boolean).join(' · '), `<em class="pos" dir="ltr">+${money(r.amount)}</em>`, '', CATICON[r.category] || 'down', 'pos');
const expRow = r => rowHtml('expenses', r, r.category, [dmy(r.date), r.method, r.notes].filter(Boolean).join(' · '), `<em class="neg" dir="ltr">−${money(r.amount)}</em>`, '', CATICON[r.category] || 'dots', 'neg');
const wpName = id => db.workplaces.find(w => w.id === id)?.name || 'משמרת';
const shiftRow = s => rowHtml('shifts', s, wpName(s.workplace_id), `${dmy(s.date)} · ${s.start_time.slice(0, 5)}-${s.end_time.slice(0, 5)} · ${C.shiftHours(s).toFixed(2)} שעות ${s.notes}`, `<em dir="ltr">${money(C.shiftPay(s))}</em>`, `<button class="tag ${s.paid ? 'paid' : ''}" data-act="togglePaid" data-id="${s.id}">${s.paid ? 'שולם' : 'טרם שולם'}</button>`, 'clock');

function barChart(months, series) {
  const max = Math.max(1, ...months.flatMap(m => series.map(s => Math.abs(m[s[0]]))));
  return `<div class="legend">${series.map(s => `<span><i class="${s[2]}"></i>${s[1]}</span>`).join('')}</div><div class="chart">${months.map(m => `<div class="col"><div class="bars">${series.map(s => `<i class="${m[s[0]] < 0 ? 'neg' : s[2]}" style="height:${Math.abs(m[s[0]]) / max * 100}%" title="${m[s[0]]}"></i>`).join('')}</div><small>${m.label}</small></div>`).join('')}</div>`;
}
function catChart(l) {
  const c = C.byCategory(l), max = c[0]?.[1] || 1;
  return c.length ? c.map(([n, v]) => `<div class="cat"><div><span>${esc(n)}</span><b>${money(v)}</b></div><div class="bar"><i style="width:${v / max * 100}%"></i></div></div>`).join('') : empty;
}

const HOME = {
  balance: () => { const s = C.summary(db); return `<section class="hero"><span class="lbl">יתרה זמינה</span><b>${money(s.balance)}</b><div class="flow"><div><i class="up">${svg(ICON.down)}</i><span>הכנסות החודש<strong>${money(s.month.inc)}</strong></span></div><div><i class="dn">${svg(ICON.up)}</i><span>הוצאות החודש<strong>${money(s.month.exp)}</strong></span></div></div></section>`; },
  quick: () => `<div class="actions">${act('expenses', 'הוצאה', 'minus')}${act('incomes', 'הכנסה', 'plus')}${act('shifts', 'משמרת', 'clock')}${act('goals', 'יעד חיסכון', 'savings')}${(Array.isArray(db.profile.ui.quick) ? db.profile.ui.quick.filter(Boolean) : []).map(q => FORMS[q.table] ? act(q.table, esc(q.label), 'plus', q.preset || {}) : '').join('')}</div>`,
  stats: () => { const s = C.summary(db); return `<div class="grid tiles">${stat('חיסכון', money(s.savings), '', 'savings')}${stat('יתרת חובות', money(s.owed), '', 'debt')}${stat('תשלומים ב-30 יום', money(s.upcomingTotal), '', 'cal')}${stat('שכר שטרם שולם', money(s.unpaid), '', 'clock')}</div>`; },
  chart: () => card('הכנסות מול הוצאות', barChart(C.lastMonths(db, 6), [['inc', 'הכנסות', 'pos'], ['exp', 'הוצאות', 'neg']])),
  categories: () => { const m = C.today().slice(0, 7); return card('הוצאות החודש לפי קטגוריה', catChart(C.inRange(db.expenses, m + '-01', m + '-31'))); },
  upcoming: () => card('תשלומים קרובים', ul(C.summary(db).upcoming.map(recRow)), '<a href="#expenses">הכל</a>'),
  recent: () => card('תנועות אחרונות', grouped(byDate([...db.incomes.map(x => ({ ...x, _r: incRow })), ...db.expenses.map(x => ({ ...x, _r: expRow })), ...db.shifts.map(x => ({ ...x, _r: shiftRow }))]).slice(0, 8), x => x._r(x))),
};
const recRow = r => rowHtml('recurring', r, r.name, `${FREQ[r.frequency]} · ${r.active ? 'לתשלום ' + dmy(r.next_date) : 'לא פעיל'}${r.active && r.next_date < C.today() ? ' · באיחור' : ''}`, `<em dir="ltr">${money(r.amount)}</em>`, r.active ? `<button class="tag" data-act="pay" data-id="${r.id}">סמן כשולם</button>` : '', CATICON[r.category] || 'cal');

function widget(w, i) {
  const s = C.summary(db), m = C.today().slice(0, 7), monthExp = C.inRange(db.expenses, m + '-01', m + '-31');
  if (w.type === 'budget') { const spent = C.sum(w.category ? monthExp.filter(e => e.category === w.category) : monthExp); return card(esc(w.title || 'תקציב ' + (w.category || 'חודשי')), `<p>${money(spent)} מתוך ${money(w.limit || 0)} · נותר ${money(C.r2((w.limit || 0) - spent))}</p>${progress(spent, Number(w.limit))}`); }
  if (w.type === 'stat') { const v = { balance: s.balance, income: s.month.inc, expense: s.month.exp, savings: s.savings, debts: s.owed, unpaid: s.unpaid }[w.metric]; return stat(esc(w.title || ''), money(v || 0)); }
  if (w.type === 'list') { const t = w.table === 'incomes' ? 'incomes' : 'expenses'; return card(esc(w.title || 'רשימה'), ul(byDate(db[t].filter(x => !w.category || x.category === w.category)).slice(0, 20).map(t === 'incomes' ? incRow : expRow))); }
  if (w.type === 'note') return card(esc(w.title || 'פתק'), `<p class="note">${esc(w.text)}</p>`);
  if (w.type === 'checklist') return card(esc(w.title || 'רשימת משימות'), (w.items || []).map((it, j) => `<label class="check"><input type="checkbox" data-check="${i}:${j}" ${it.done ? 'checked' : ''}> ${esc(it.text)}</label>`).join(''));
  if (w.type === 'chart') return card(esc(w.title || 'גרף'), w.chart === 'categories' ? catChart(monthExp) : barChart(C.lastMonths(db, 6), [['inc', 'הכנסות', 'pos'], ['exp', 'הוצאות', 'neg']]));
  if (w.type === 'button' && FORMS[w.table]) return `<div class="quick">${addBtn(w.table, esc(w.title || 'הוספה'), w.preset || {})}</div>`;
  return '';
}

const VIEWS = {
  home: () => { const ui = db.profile.ui, order = (Array.isArray(ui.home) ? ui.home : ['balance', 'quick', 'stats', 'chart', 'categories', 'upcoming', 'recent']).filter(k => HOME[k]); return order.map(k => HOME[k]()).join(''); },
  income: () => {
    const sh = filtered(db.shifts), t = C.today();
    const per = (from, to) => { const l = C.inRange(db.shifts, from, to); return `${money(C.sum(l, C.shiftPay))}<small>${C.sum(l, C.shiftHours).toFixed(1)} שעות</small>`; };
    const days = {}; sh.forEach(s => (days[s.date] ||= []).push(s));
    return `<h2>הכנסות ועבודה</h2><div class="grid three">${stat('היום', per(t, t))}${stat('השבוע', per(C.weekStart(t), C.addDays(C.weekStart(t), 6)))}${stat('החודש', per(t.slice(0, 7) + '-01', t.slice(0, 7) + '-31'))}</div>${filterBar(true)}
    ${card('משמרות', grouped(sh, shiftRow), addBtn('shifts'))}
    ${card('סיכום יומי', Object.keys(days).length ? `<table>${Object.entries(days).slice(0, 31).map(([d, l]) => `<tr><td>${dmy(d)}</td><td>${C.sum(l, C.shiftHours).toFixed(2)} ש׳</td><td>${money(C.sum(l, C.shiftPay))}</td></tr>`).join('')}</table>` : empty)}
    ${card('מקומות עבודה', ul(db.workplaces.map(w => rowHtml('workplaces', w, w.name, 'תעריף שעתי', money(w.hourly_rate)))), addBtn('workplaces'))}
    ${card('הכנסות נוספות', grouped(filtered(db.incomes), incRow), addBtn('incomes'))}`;
  },
  expenses: () => `<h2>הוצאות</h2>${filterBar(true)}${card(`הוצאות · ${money(C.sum(filtered(db.expenses)))}`, grouped(filtered(db.expenses), expRow), addBtn('expenses'))}
    ${card('קבועות, חשבונות, מנויים והתחייבויות', ul([...db.recurring].sort((a, b) => b.active - a.active || a.next_date.localeCompare(b.next_date)).map(recRow)), addBtn('recurring'))}
    ${card('שולמו', ul(byDate(db.expenses.filter(e => e.recurring_id)).slice(0, 20).map(expRow)))}`,
  savings: () => {
    const block = (t, et, key, r, head, bar, label) => card(esc(r.name), `${head}${bar}<div class="quick">${addBtn(et, label, { [key]: r.id })}<button class="mini" data-act="edit" data-t="${t}" data-id="${r.id}">עריכה</button><button class="mini" data-act="del" data-t="${t}" data-id="${r.id}">מחיקה</button></div><details><summary>היסטוריה</summary>${ul(byDate(db[et].filter(e => e[key] === r.id)).map(e => rowHtml(et, e, t === 'debts' ? 'החזר' : e.amount > 0 ? 'הפקדה' : 'משיכה', `${dmy(e.date)} ${e.notes}`, money(e.amount))))}</details>`);
    return `<h2>חיסכון וחובות</h2><div class="quick">${addBtn('goals', '+ יעד חיסכון')}${addBtn('debts', '+ חוב / הלוואה')}</div>
    ${db.goals.map(g => { const s = C.goalSaved(db, g.id); return block('goals', 'goal_entries', 'goal_id', g, `<p>${money(s)} מתוך ${money(g.target)}</p>`, progress(s, g.target), '+ הפקדה / משיכה'); }).join('')}
    ${db.debts.map(d => { const left = C.debtLeft(db, d); return block('debts', 'debt_entries', 'debt_id', d, `<p>נותר ${money(left)} מתוך ${money(d.principal)}${d.monthly_payment > 0 ? ' · החזר חודשי ' + money(d.monthly_payment) : ''}${d.due_date ? ' · פירעון ' + dmy(d.due_date) : ''}</p>`, progress(d.principal - left, d.principal), '+ רישום החזר'); }).join('')}
    ${db.goals.length + db.debts.length ? '' : empty}`;
  },
  reports: () => {
    const t = C.totals(db, filter.from, filter.to), m = C.lastMonths(db, 6), [prev, cur] = m.slice(-2);
    const diff = (a, b) => `${money(a)}<small>${b ? (a >= b ? '▲' : '▼') + Math.abs(Math.round((a - b) / Math.abs(b) * 100)) + '% מהחודש הקודם' : ''}</small>`;
    return `<h2>דוחות</h2>${filterBar()}<div class="grid">${stat('הכנסות בטווח', money(t.inc), 'pos')}${stat('הוצאות בטווח', money(t.exp), 'neg')}${stat('הפרש', money(t.net))}${stat('נטו לחיסכון', money(t.saved))}</div>
    <div class="grid">${stat('הכנסות החודש', diff(cur.inc, prev.inc))}${stat('הוצאות החודש', diff(cur.exp, prev.exp))}</div>
    ${card('הכנסות מול הוצאות', barChart(m, [['inc', 'הכנסות', 'pos'], ['exp', 'הוצאות', 'neg']]))}${card('יתרה חודשית (הכנסות פחות הוצאות)', barChart(m, [['net', 'יתרה', 'acc']]) + `<table>${m.map(x => `<tr><td>${x.label}</td><td>${money(x.net)}</td></tr>`).join('')}</table>`)}
    ${card('הוצאות לפי קטגוריה', catChart(C.inRange(db.expenses, filter.from, filter.to)))}${card('חיסכון נטו לפי חודש', barChart(m, [['saved', 'חיסכון', 'acc']]))}
    <div class="quick"><button class="mini" data-act="csv">ייצוא ל-Excel</button><button class="mini" data-act="print">שמירה כ-PDF</button></div>`;
  },
  more: () => `<h2>עוד</h2><div class="menu">${db.screens.map(s => `<a href="#s/${s.id}">${esc(s.icon)} ${esc(s.title)}</a>`).join('')}<a href="#support">${svg(ICON.headset)}שירות לקוחות</a>${SUP.isAdmin() ? `<a href="#inbox">${svg(ICON.msg)}הודעות לקוחות</a>` : ''}<a href="#reports">${svg(ICON.chart)}דוחות</a><a href="#history">${svg(ICON.clock)}היסטוריית שינויים</a><a href="#settings">${svg(ICON.sliders)}הגדרות</a></div>`,
  settings: () => `<h2>הגדרות</h2>${card('פרופיל', `<form id="profile">${fieldHtml(f('name', 'שם'), db.profile.name)}${fieldHtml(f('currency', 'מטבע', 'select', { options: ['₪', '$', '€', '£'] }), db.profile.currency)}${fieldHtml(f('hourly_rate', 'תעריף שעתי ברירת מחדל', 'number'), db.profile.hourly_rate)}<button class="btn">שמירה</button></form><small>${esc(user.email)}</small>`)}
    ${card('עיצוב', `<form id="theme">${Object.entries(COLORS).map(([k, [l, d]]) => `<label class="color">${l}<input type="color" name="${k}" value="${esc(db.profile.ui.theme?.[k] || d)}"></label>`).join('')}${fieldHtml(f('font', 'פונט', 'select', { options: Object.keys(FONTS) }), db.profile.ui.theme?.font || 'Heebo')}<button class="btn">שמירת עיצוב</button><button type="button" class="btn ghost" data-act="resetUi">חזרה לעיצוב ברירת המחדל</button></form>`)}
    ${card('קטגוריות', ul(db.categories.map(c => rowHtml('categories', c, c.name, c.kind === 'income' ? 'הכנסה' : 'הוצאה', ''))), addBtn('categories'))}
    ${card('שינוי סיסמה', '<form id="password"><label>סיסמה חדשה<input type="password" name="p" minlength="8" autocomplete="new-password" required></label><button class="btn">עדכון</button></form>')}
    ${card('הנתונים שלי', '<div class="quick"><button class="mini" data-act="csv">ייצוא ל-Excel</button><button class="mini" data-act="json">גיבוי מלא</button></div><button class="btn danger" data-act="deleteAccount">מחיקת חשבון וכל הנתונים</button><button class="btn ghost" data-act="logout">התנתקות</button>')}`,
  history: () => `<h2>היסטוריית שינויים של העוזר</h2>${card('', ul([...db.changes].sort((a, b) => b.created_at.localeCompare(a.created_at)).map(c => `<li><div><b>${esc(c.summary)}</b><small>${new Date(c.created_at).toLocaleString('he-IL')}</small></div>${c.undone ? '<span class="tag">בוטל</span>' : `<button class="mini" data-act="undo" data-id="${c.id}">ביטול</button>`}</li>`)))}`,
  screen: id => { const s = db.screens.find(s => s.id === id); return s ? `<h2>${esc(s.icon)} ${esc(s.title)}</h2>${s.widgets.map(widget).join('') || empty}` : empty; },
  assistant: () => AI.view(),
};

// ---------- עיצוב ----------
const COLORS = { bg: ['רקע', '#f4f1ff'], card: ['כרטיסים', '#ffffff'], text: ['טקסט', '#1b1340'], primary: ['צבע ראשי', '#6c3bff'], onPrimary: ['טקסט על כפתורים', '#ffffff'], pos: ['חיובי', '#12b886'], neg: ['שלילי', '#ff4d8d'] };
// אייקוני קו; אייקון שהמשתמש או העוזר בחרו גובר עליהם
const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON = { home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10', income: 'M3 8h18v12H3zM8 8V5h8v3M3 13h18', assistant: 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z', expenses: 'M3 6h18v13H3zM3 10h18M7 15h4', savings: 'M12 3a9 9 0 109 9h-9zM16 3.5A9 9 0 0120.500 8H16z', more: 'M4 7h16M4 12h16M4 17h16', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', clock: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6', debt: 'M4 7h16v10H4zM12 10v4M8 12h.01M16 12h.01', cal: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5' };
Object.assign(ICON, { cart: 'M3 4h2l2.4 10.2a1 1 0 001 .8h8.4a1 1 0 001-.8L19 8H6M9.5 19.5h.01M17 19.5h.01', bag: 'M6 8h12l1 12H5zM9 8V6a3 3 0 016 0v2', bus: 'M5 4h14v12H5zM5 11h14M8 19v-3M16 19v-3M8 14h.01M16 14h.01', fuel: 'M5 20V5a1 1 0 011-1h7a1 1 0 011 1v15M4 20h11M14 9h2.5a1.5 1.5 0 011.5 1.5V16a1.5 1.5 0 003 0V8l-3-3M7.5 8h4', doc: 'M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h6', heart: 'M12 20s-7-4.5-7-10a4 4 0 017-2.5A4 4 0 0119 10c0 5.5-7 10-7 10z', star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z', shirt: 'M8 4L3 7l2.5 4L8 10v10h8V10l2.5 1L21 7l-5-3a4 4 0 01-8 0z', dots: 'M5 12h.01M12 12h.01M19 12h.01', gift: 'M4 11h16v9H4zM3 8h18v3H3zM12 8v12M12 8C9 8 8 6.5 8 5.5S9 3.5 10 4c1 .5 2 2 2 4zM12 8c3 0 4-1.5 4-2.5S15 3.5 14 4c-1 .5-2 2-2 4z', edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4', trash: 'M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3', headset: 'M4 14v-2a8 8 0 0116 0v2M4 14h3v5H4zM17 14h3v5h-3zM17 19c0 1.5-2 2-5 2', send: 'M4 12l16-8-6 16-3-7z', chart: 'M5 20V10M12 20V4M19 20v-7', sliders: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 4v6M8 14v6', msg: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5' });
const CATICON = { 'מזון': 'cart', 'קניות': 'bag', 'תחבורה': 'bus', 'דלק': 'fuel', 'חשבונות': 'doc', 'בריאות': 'heart', 'בילויים': 'star', 'ביגוד': 'shirt', 'בית': 'home', 'משכורת': 'income', 'מתנה': 'gift', 'עבודה מזדמנת': 'clock', 'מזומן': 'debt', 'העברה': 'up', 'עסק': 'income' };
const gi = ic => [...String(ic)].reduce((a, c) => a + c.charCodeAt(0), 0) % 6;
const av = (ic, cls = '') => `<span class="av ${cls} ${cls === 'pos' ? '' : 'g' + gi(ic)}">${svg(ICON[ic] || ICON.dots)}</span>`;
const dayLabel = d => { const t = C.today(); if (d === t) return 'היום'; if (d === C.addDays(t, -1)) return 'אתמול'; const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' }); };
const grouped = (list, fn) => { if (!list.length) return empty; let out = '', cur = ''; list.forEach(r => { if (r.date !== cur) { out += `${cur ? '</ul>' : ''}<h4 class="dayh">${dayLabel(r.date)}</h4><ul class="rows">`; cur = r.date; } out += fn(r); }); return out + '</ul>'; };
const FONTS = { Heebo: 'Heebo', Assistant: 'Assistant', Rubik: 'Rubik', 'Varela Round': '"Varela Round"', 'Frank Ruhl Libre': '"Frank Ruhl Libre"' };
const NAV = { home: ['🏠', 'בית'], income: ['💼', 'הכנסות'], assistant: ['✨', 'עוזר'], expenses: ['💳', 'הוצאות'], savings: ['🎯', 'חיסכון'], more: ['☰', 'עוד'] };
function applyTheme() {
  const ui = db?.profile.ui || {}, th = ui.theme || {}, s = document.documentElement.style;
  for (const [k, [, d]] of Object.entries(COLORS)) s.setProperty('--' + k, /^#[0-9a-f]{6}$/i.test(th[k]) ? th[k] : d);
  s.setProperty('--font', FONTS[th.font] || 'Heebo');
  s.setProperty('--radius', Math.min(32, Math.max(0, Number(th.radius ?? 20))) + 'px');
  document.body.dataset.buttons = ['pill', 'square', 'outline'].includes(th.buttons) ? th.buttons : '';
  document.body.dataset.density = th.density === 'compact' ? 'compact' : '';
  document.body.dataset.pattern = ['glow', 'plain', 'grid'].includes(th.background) ? th.background : 'glow';
  $('meta[name=theme-color]').content = s.getPropertyValue('--bg');
}

// ---------- ניתוב ----------
function route() { const [v, id] = (location.hash.slice(1) || 'home').split('/'); return v === 's' ? ['screen', id] : [VIEWS[v] ? v : 'home', id]; }
function headerHtml() {
  const h = new Date().getHours(), hi = h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 18 ? 'צהריים טובים' : 'ערב טוב', nm = db.profile.name || user.email.split('@')[0], un = SUP.unread();
  return `<header class="top"><a href="#settings" class="avatar" aria-label="הגדרות">${esc([...nm][0]?.toUpperCase() || '•')}</a><div class="hi"><small>${hi}</small><b>${esc(nm)}</b></div><a href="#${SUP.isAdmin() ? 'inbox' : 'support'}" class="hbtn" aria-label="שירות לקוחות">${svg(ICON.headset)}${un ? `<i class="badge">${un}</i>` : ''}</a></header>`;
}
function render() {
  if (!user || !db || recovering) return;
  applyTheme();
  const [v, id] = route(), icons = db.profile.ui.icons || {};
  $('#app').innerHTML = `${headerHtml()}<main>${VIEWS[v](id)}</main>
  <nav>${Object.entries(NAV).map(([k, [i, l]]) => `<a href="#${k}" class="${k === v ? 'on' : ''} ${k}"><i>${icons[k] ? esc(icons[k]) : svg(ICON[k])}</i>${l}</a>`).join('')}</nav>`;
  const key = v + (id || ''), changed = key !== lastKey; lastKey = key;
  $('#app').classList.toggle('enter', changed && !calm());
  if (changed) {
    [...$('main').children].forEach((el, i) => el.style.setProperty('--i', Math.min(i, 8)));
    document.querySelectorAll('main .circle, main .tiles .stat, main .grid > .stat, main .menu a').forEach((el, i) => el.style.setProperty('--j', Math.min(i, 14)));
  }
  animateNumbers(changed);
  if (v === 'assistant') AI.mounted();
  if (v === 'support') SUP.mount(); else if (v === 'inbox') SUP.mountInbox(id);
}

// מספרים שסופרים עד הערך הסופי: מאפס בכניסה למסך, ומהערך הקודם בעדכון
function animateNumbers(fromZero) {
  const els = [...document.querySelectorAll('.hero [data-n], .stat [data-n]')], nums = els.map(e => Number(e.dataset.n));
  const base = fromZero ? nums.map(() => 0) : lastNums.length === nums.length ? lastNums : nums;
  lastNums = nums;
  if (calm()) return;
  const cur = db.profile.currency, t0 = performance.now(), run = [];
  els.forEach((el, i) => { if (base[i] !== nums[i]) run.push([el, base[i], nums[i], el.textContent]); });
  if (!run.length) return;
  run.forEach(([el, a]) => el.textContent = cur + Math.round(a).toLocaleString('he-IL'));
  const tick = now => {
    const p = Math.min(1, (now - t0) / 1100), e = 1 - Math.pow(1 - p, 4);
    run.forEach(([el, a, b, end]) => el.textContent = p >= 1 ? end : cur + Math.round(a + (b - a) * e).toLocaleString('he-IL'));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// חגיגה כשיעד חיסכון הושג או חוב נפרע במלואו
function confetti() {
  if (calm()) return;
  const c = document.createElement('canvas'), dpr = Math.min(2, devicePixelRatio || 1), W = innerWidth, H = innerHeight;
  c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:30'; c.width = W * dpr; c.height = H * dpr;
  document.body.appendChild(c); const x = c.getContext('2d'); x.scale(dpr, dpr);
  const cols = ['#e8408c', '#5b3fe0', '#fbbf24', '#34d399', '#60a5fa', '#f97316'];
  const P = Array.from({ length: 120 }, () => ({ x: W / 2, y: H * .62, vx: (Math.random() - .5) * 15, vy: -Math.random() * 17 - 6, s: 6 + Math.random() * 6, r: Math.random() * 6, vr: (Math.random() - .5) * .4, c: cols[Math.random() * cols.length | 0] }));
  let t = 0;
  (function f() {
    x.clearRect(0, 0, W, H);
    P.forEach(p => { p.vy += .45; p.x += p.vx; p.y += p.vy; p.vx *= .99; p.r += p.vr; x.save(); x.translate(p.x, p.y); x.rotate(p.r); x.fillStyle = p.c; x.globalAlpha = Math.max(0, 1 - t / 120); x.fillRect(-p.s / 2, -p.s / 3, p.s, p.s * .6); x.restore(); });
    ++t < 125 ? requestAnimationFrame(f) : c.remove();
  })();
}

// ---------- התחברות ----------
function authView(mode = 'login', note = '') {
  applyTheme(); lastKey = '';
  const title = { login: 'התחברות', signup: 'הרשמה', forgot: 'איפוס סיסמה', recover: 'בחירת סיסמה חדשה' }[mode];
  $('#app').innerHTML = `<div class="auth"><h1 class="logo">MY <span>FINANCE</span></h1><section class="card"><h2>${title}</h2>${note ? `<p class="notice">${note}</p>` : ''}<form id="auth">
  ${mode === 'signup' ? '<label>שם<input name="name" autocomplete="name" required></label>' : ''}
  ${mode !== 'recover' ? '<label>אימייל<input name="email" type="email" autocomplete="email" dir="ltr" required></label>' : ''}
  ${mode !== 'forgot' ? `<label>סיסמה<input name="password" type="password" minlength="8" dir="ltr" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" required></label>` : ''}
  <button class="btn">${title}</button></form>
  <div class="links">${mode === 'login' ? '<button data-auth="signup">אין לך חשבון? הרשמה</button><button data-auth="forgot">שכחתי סיסמה</button><button data-act="resend">שליחה חוזרת של מייל אימות</button>' : mode !== 'recover' ? '<button data-auth="login">חזרה להתחברות</button>' : ''}</div></section></div>`;
  $('#auth').onsubmit = guard(async ev => {
    ev.preventDefault(); const e = ev.target.elements, redirect = location.origin + location.pathname;
    const email = e.email?.value.trim(), password = e.password?.value, btn = $('#auth .btn'); btn.disabled = true;
    try {
      if (mode === 'login') ok(await sb.auth.signInWithPassword({ email, password }));
      if (mode === 'signup') { const d = ok(await sb.auth.signUp({ email, password, options: { data: { name: e.name.value.trim() }, emailRedirectTo: redirect } })); if (!d.session) authView('login', 'שלחנו מייל אימות. לחצו על הקישור ואז התחברו.'); }
      if (mode === 'forgot') { ok(await sb.auth.resetPasswordForEmail(email, { redirectTo: redirect })); authView('login', 'אם הכתובת רשומה, נשלח אליה קישור לאיפוס.'); }
      if (mode === 'recover') { ok(await sb.auth.updateUser({ password })); recovering = false; await enter(); toast('הסיסמה עודכנה ✓'); }
    } finally { btn.disabled = false; }
  });
}
async function enter() {
  $('#app').innerHTML = '<p class="loading">טוען…</p>';
  try { await load(); await SUP.init(); render(); }
  catch (e) { console.error(e); $('#app').innerHTML = `<div class="auth"><p class="notice">${esc(heErr(e))}</p><button class="btn" data-act="reload">ניסיון חוזר</button><button class="btn ghost" data-act="logout">התנתקות</button></div>`; }
}

// ---------- ייצוא ----------
function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
function csv() {
  const q = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && typeof v !== 'number') s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const rows = [['סוג', 'תאריך', 'תיאור', 'קטגוריה', 'סכום', 'אמצעי תשלום', 'הערות']];
  const r = a => C.inRange(a, filter.from, filter.to);
  r(db.incomes).forEach(x => rows.push(['הכנסה', x.date, x.source, x.category, Number(x.amount), x.method, x.notes]));
  r(db.expenses).forEach(x => rows.push(['הוצאה', x.date, '', x.category, Number(x.amount), x.method, x.notes]));
  r(db.shifts).forEach(x => rows.push([x.paid ? 'משמרת (שולם)' : 'משמרת (טרם שולם)', x.date, wpName(x.workplace_id), `${C.shiftHours(x).toFixed(2)} שעות`, C.shiftPay(x), '', x.notes]));
  r(db.goal_entries).forEach(x => rows.push(['חיסכון', x.date, db.goals.find(g => g.id === x.goal_id)?.name, '', Number(x.amount), '', x.notes]));
  r(db.debt_entries).forEach(x => rows.push(['החזר חוב', x.date, db.debts.find(g => g.id === x.debt_id)?.name, '', Number(x.amount), '', x.notes]));
  download('my-finance.csv', '﻿' + rows.map(x => x.map(q).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
}

// ---------- אירועים ----------
const ACT = {
  close: closeSheet, reload: () => location.reload(), print: () => window.print(), csv,
  json: () => download('my-finance-backup.json', JSON.stringify(db, null, 2), 'application/json'),
  add: el => openForm(el.dataset.t, null, el.dataset.preset ? JSON.parse(el.dataset.preset) : {}),
  edit: el => openForm(el.dataset.t, el.dataset.id),
  del: async el => { if (!confirm('למחוק? לא ניתן לשחזר.')) return; await remove(el.dataset.t, el.dataset.id); render(); toast('נמחק'); },
  togglePaid: async el => { const s = db.shifts.find(s => s.id === el.dataset.id); await update('shifts', s.id, { paid: !s.paid, paid_date: s.paid ? null : C.today() }); render(); },
  pay: async el => {
    const r = db.recurring.find(r => r.id === el.dataset.id); if (!confirm(`לרשום תשלום עבור ${r.name}?`)) return; el.disabled = true;
    await insert('expenses', { amount: r.amount, date: C.today(), category: r.category, method: '', notes: r.name, recurring_id: r.id });
    await update('recurring', r.id, r.frequency === 'once' ? { active: false } : { next_date: C.nextDate(r.next_date, r.frequency, r.anchor_day) });
    render(); toast('התשלום נרשם ✓');
  },
  logout: async () => { await sb.auth.signOut(); },
  resend: async () => { const email = $('#auth').elements.email.value.trim(); if (!email) return toast('הזינו אימייל', true); ok(await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: location.origin + location.pathname } })); toast('נשלח'); },
  resetUi: async () => { await update('profiles', user.id, { ui: {} }); render(); },
  deleteAccount: async () => { if (prompt('פעולה בלתי הפיכה. כתבו "מחק" לאישור') !== 'מחק') return; ok(await sb.rpc('delete_my_account')); await sb.auth.signOut({ scope: 'local' }); toast('החשבון נמחק'); },
  undo: async el => { if (confirm('לבטל את השינוי?')) { await AI.undo(el.dataset.id); render(); toast('השינוי בוטל'); } },
  approve: () => AI.approve(), reject: () => AI.reject(), consent: () => AI.consent(),
};
document.addEventListener('click', guard(async ev => {
  const a = ev.target.closest('[data-auth]'); if (a) return authView(a.dataset.auth);
  const el = ev.target.closest('[data-act]'); if (el) { ev.preventDefault(); await ACT[el.dataset.act](el); }
  if (ev.target.id === 'modal') closeSheet();
}));
document.addEventListener('change', guard(async ev => {
  const d = ev.target.dataset;
  if (d.f) { filter[d.f] = ev.target.value; render(); }
  if (d.check) { const [i, j] = d.check.split(':'), s = db.screens.find(s => s.id === route()[1]), w = structuredClone(s.widgets); w[i].items[j].done = ev.target.checked; await update('screens', s.id, { widgets: w }); }
}));
document.addEventListener('submit', guard(async ev => {
  const form = ev.target, e = form.elements;
  if (!['profile', 'theme', 'password'].includes(form.id)) return;
  ev.preventDefault();
  if (form.id === 'profile') await update('profiles', user.id, { name: e.namedItem('name').value, currency: e.currency.value, hourly_rate: Number(e.hourly_rate.value) });
  if (form.id === 'theme') { const theme = { ...db.profile.ui.theme, font: e.font.value }; Object.keys(COLORS).forEach(k => theme[k] = e[k].value); await update('profiles', user.id, { ui: { ...db.profile.ui, theme } }); }
  if (form.id === 'password') { ok(await sb.auth.updateUser({ password: e.p.value })); form.reset(); }
  render(); toast('נשמר ✓');
}));
window.addEventListener('hashchange', () => { if (!user) return; filter = { from: '', to: '', q: '' }; closeSheet(); render(); scrollTo(0, 0); });

function start() {
  const cfg = window.MF_CONFIG || {};
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_KEY) return void ($('#app').innerHTML = '<div class="auth"><h1 class="logo">MY <span>FINANCE</span></h1><p class="notice">נשאר שלב אחד: למלא את כתובת Supabase והמפתח הציבורי בקובץ config.js (ראו מדריך ההקמה).</p></div>');
  if (!window.supabase) return void ($('#app').innerHTML = '<p class="loading">לא ניתן לטעון את ספריית ההתחברות. בדקו את החיבור ורעננו.</p>');
  sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY);
  const linkError = new URLSearchParams(location.hash.slice(1)).get('error_description');
  sb.auth.onAuthStateChange((event, session) => setTimeout(() => { // מחוץ ל-callback כדי למנוע נעילה
    if (event === 'PASSWORD_RECOVERY') { recovering = true; user = session.user; return authView('recover'); }
    if (!session) { user = db = null; recovering = false; AI.reset(); SUP.reset(); closeSheet(); return authView('login', linkError ? 'הקישור אינו תקף או שפג תוקפו. בקשו קישור חדש.' : ''); }
    if (recovering || user?.id === session.user.id && db) return;
    if (user?.id !== session.user.id) { AI.reset(); SUP.reset(); }
    user = session.user; db = null; enter();
  }, 0));
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
window.addEventListener('DOMContentLoaded', start);
