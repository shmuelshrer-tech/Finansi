// עוזר AI: המודל רק מציע פעולות. הביצוע בדפדפן, עם ההרשאות של המשתמש המחובר (RLS), ורק אחרי אישור.
const AI = (() => {
let chat = [], pending = null, busy = false;
const COLS = {
  incomes: ['amount', 'date', 'source', 'category', 'method', 'notes'],
  expenses: ['amount', 'date', 'category', 'method', 'notes'],
  shifts: ['workplace_id', 'date', 'start_time', 'end_time', 'break_minutes', 'hourly_rate', 'paid', 'paid_date', 'notes'],
  workplaces: ['name', 'hourly_rate'], categories: ['kind', 'name'],
  recurring: ['name', 'amount', 'category', 'frequency', 'next_date', 'anchor_day', 'active', 'notes'],
  goals: ['name', 'target'], goal_entries: ['goal_id', 'amount', 'date', 'notes'],
  debts: ['name', 'principal', 'due_date', 'monthly_payment', 'notes'], debt_entries: ['debt_id', 'amount', 'date', 'notes'],
  screens: ['title', 'icon', 'widgets'], profiles: ['name', 'currency', 'hourly_rate', 'ui'],
};
const NAMES = { incomes: 'הכנסה', expenses: 'הוצאה', shifts: 'משמרת', workplaces: 'מקום עבודה', categories: 'קטגוריה', recurring: 'תשלום קבוע', goals: 'יעד חיסכון', goal_entries: 'פעולת חיסכון', debts: 'חוב', debt_entries: 'החזר חוב', screens: 'מסך', profiles: 'הגדרות ועיצוב' };
const VERB = { insert: 'הוספת', update: 'עדכון', delete: 'מחיקת' };
const LABEL = { amount: 'סכום', date: 'תאריך', source: 'מקור', category: 'קטגוריה', method: 'תשלום', notes: 'הערות', start_time: 'התחלה', end_time: 'סיום', break_minutes: 'הפסקה', hourly_rate: 'תעריף', paid: 'שולם', name: 'שם', title: 'כותרת', target: 'יעד', principal: 'קרן', next_date: 'תאריך הבא', frequency: 'תדירות' };

function validate(actions) {
  if (!Array.isArray(actions) || actions.length > 30) throw new Error('הצעה לא תקינה מהעוזר');
  const refs = new Set();
  return actions.map(a => {
    if (!COLS[a.table] || !VERB[a.op]) throw new Error('העוזר הציע פעולה שאינה נתמכת');
    if (a.table === 'profiles' && a.op !== 'update') throw new Error('פעולה לא מותרת על הפרופיל');
    let before = null;
    if (a.op !== 'insert') {
      const id = a.table === 'profiles' ? user.id : a.id;
      before = list(a.table).find(r => r[keyOf(a.table)] === id);
      if (!before) throw new Error('הרשומה המבוקשת לא נמצאה');
    }
    const data = {};
    if (a.op !== 'delete') {
      for (const k of COLS[a.table]) if (a.data && a.data[k] !== undefined) data[k] = a.data[k];
      if (a.table === 'profiles' && data.ui) { // מיזוג כדי לא לאבד הגדרות קיימות
        const cur = before.ui || {};
        data.ui = { ...cur, ...data.ui, theme: { ...cur.theme, ...data.ui.theme }, icons: { ...cur.icons, ...data.ui.icons } };
      }
      if (data.widgets && !(Array.isArray(data.widgets) && data.widgets.every(w => w && typeof w === 'object' && (!w.items || Array.isArray(w.items) && w.items.every(Boolean))))) throw new Error('מבנה מסך לא תקין');
      if (!Object.keys(data).length) throw new Error('פעולה ללא נתונים');
      if (a.table === 'recurring' && data.next_date) data.anchor_day = Number(String(data.next_date).slice(8));
    }
    if (a.ref) refs.add('$' + a.ref);
    return { op: a.op, table: a.table, id: before?.[keyOf(a.table)], ref: a.ref, data, before: before && structuredClone(before) };
  });
}

function describe(a) {
  const show = o => Object.entries(o).filter(([k, v]) => LABEL[k] && v !== '' && v != null).map(([k, v]) => `${LABEL[k]}: ${v}`).join(' · ');
  let extra = '';
  if (a.table === 'profiles' && a.data.ui) extra = 'שינוי עיצוב / סידור הממשק';
  if (a.data.widgets) extra = `${a.data.widgets.length} רכיבים: ${a.data.widgets.map(w => w.title || w.type).join(', ')}`;
  const body = a.op === 'delete' ? show(a.before) : [show(a.data), extra].filter(Boolean).join(' · ');
  return `<li class="${a.op}"><b>${VERB[a.op]} ${NAMES[a.table]}</b><small>${esc(body)}</small></li>`;
}

// ילדים שנמחקים או מנותקים יחד עם רשומת אב - נשמרים לצורך ביטול
const CHILD = { goals: ['goal_entries', 'goal_id'], debts: ['debt_entries', 'debt_id'], workplaces: ['shifts', 'workplace_id'], recurring: ['expenses', 'recurring_id'] };
async function revert(done) {
  for (const o of [...done].reverse()) {
    if (o.op === 'insert') { if (list(o.table).some(r => r.id === o.id)) await remove(o.table, o.id); }
    if (o.op === 'update') { const d = {}; Object.keys(o.data).forEach(k => d[k] = o.before[k]); if (list(o.table).some(r => r[keyOf(o.table)] === o.id)) await update(o.table, o.id, d); }
    if (o.op === 'delete') {
      if (!list(o.table).some(r => r.id === o.id)) await insert(o.table, o.before);
      const [t, k] = CHILD[o.table] || [];
      for (const c of o.children || []) db[t].some(r => r.id === c.id) ? await update(t, c.id, { [k]: o.id }) : await insert(t, c);
    }
  }
}
async function execute(summary, actions) {
  const done = [], refs = {};
  const resolve = d => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === 'string' && v[0] === '$' && refs[v.slice(1)] ? refs[v.slice(1)] : v]));
  try {
    for (const a of actions) {
      const o = { op: a.op, table: a.table, id: a.id, data: resolve(a.data), before: a.before };
      if (a.op === 'insert') { const row = await insert(a.table, o.data); o.id = row.id; if (a.ref) refs[a.ref] = row.id; }
      if (a.op === 'update') await update(a.table, a.id, o.data);
      if (a.op === 'delete') { const [t, k] = CHILD[a.table] || []; o.children = t ? structuredClone(db[t].filter(r => r[k] === a.id)) : []; await remove(a.table, a.id); }
      done.push(o);
    }
    await insert('changes', { summary, ops: done });
  } catch (e) { await revert(done); throw e; }
}

function context() {
  const recent = a => byDate(a).slice(0, 120).map(({ user_id, created_at, ...r }) => r);
  const strip = a => a.map(({ user_id, created_at, ...r }) => r);
  const m = C.today().slice(0, 7), s = C.summary(db);
  return {
    today: C.today(), profile: { name: db.profile.name, currency: db.profile.currency, hourly_rate: db.profile.hourly_rate, ui: db.profile.ui },
    totals: { balance: s.balance, savings: s.savings, owed: s.owed, unpaid_salary: s.unpaid, upcoming_30_days: s.upcomingTotal },
    months: C.lastMonths(db, 12), this_month_expenses_by_category: C.byCategory(C.inRange(db.expenses, m + '-01', m + '-31')),
    categories: strip(db.categories), workplaces: strip(db.workplaces), recurring: strip(db.recurring), screens: strip(db.screens),
    goals: db.goals.map(g => ({ id: g.id, name: g.name, target: g.target, saved: C.goalSaved(db, g.id) })),
    debts: db.debts.map(d => ({ id: d.id, name: d.name, principal: d.principal, remaining: C.debtLeft(db, d), due_date: d.due_date })),
    incomes: recent(db.incomes), expenses: recent(db.expenses), shifts: recent(db.shifts).map(x => ({ ...x, pay: C.shiftPay(x) })),
    goal_entries: recent(db.goal_entries), debt_entries: recent(db.debt_entries),
  };
}

async function send(text) {
  if (busy) return;
  pending = null; busy = true; chat.push({ role: 'user', text }); render();
  const owner = user.id;
  try {
    const { data, error } = await sb.functions.invoke('assistant', { body: { messages: chat.filter(m => !m.error).slice(-10), context: context() } });
    if (owner !== user?.id) return;
    if (error) {
      let code = ''; try { code = (await error.context.json()).error; } catch {}
      throw new Error({ quota: 'הגעת למכסת העוזר היומית (30 בקשות). נסו שוב מחר.', busy: 'מכסת ה-AI החינמית עמוסה כרגע. נסו שוב מאוחר יותר.', nokey: 'חסר מפתח Gemini בשרת (ראו מדריך ההקמה).' }[code] || 'העוזר אינו זמין. ודאו שפונקציית assistant הותקנה לפי המדריך.');
    }
    let reply = String(data.reply || '');
    if (data.actions?.length) {
      try { pending = { summary: String(data.summary || text).slice(0, 200), actions: validate(data.actions) }; }
      catch (e) { reply += `\n(לא ניתן להציג את ההצעה: ${e.message})`; }
    }
    chat.push({ role: 'assistant', text: reply || 'הנה ההצעה:' });
  } catch (e) { chat.push({ role: 'assistant', text: e.message, error: true }); }
  finally { busy = false; if (route()[0] === 'assistant') render(); }
}

const consentKey = () => 'mf-ai-' + user.id;
const consented = () => { try { return localStorage.getItem(consentKey()) === '1'; } catch { return true; } };
return {
  view() {
    if (!consented()) return `<h2>העוזר האישי</h2>${card('לפני שמתחילים', '<p>כדי לענות, העוזר שולח את הבקשה ותקציר של הנתונים הפיננסיים שלך ל-Google Gemini. במסלול החינמי Google רשאית להשתמש בתוכן לשיפור מוצריה, וייתכן שאנשים יסקרו אותו. אין להקליד סיסמאות, מספרי אשראי או פרטי בנק.</p><button class="btn" data-act="consent">הבנתי ואני מסכים/ה</button>')}`;
    const ideas = ['כמה הוצאתי החודש?', 'הוסף משמרת של 8 שעות', 'שנה את הצבעים לכחול כהה וזהב', 'צור לי מסך לניהול תקציב'];
    return `<h2>העוזר האישי</h2><div class="chat">${chat.length ? '' : `<div class="quick">${ideas.map(i => `<button class="mini" data-idea="${i}">${i}</button>`).join('')}</div>`}${chat.map(m => `<div class="msg ${m.role}">${esc(m.text)}</div>`).join('')}${busy ? '<div class="msg assistant typing" aria-label="חושב"><i></i><i></i><i></i></div>' : ''}
    ${pending ? `<section class="card preview"><h3>תצוגה מקדימה: ${esc(pending.summary)}</h3><ul class="ops">${pending.actions.map(describe).join('')}</ul><div class="quick"><button class="btn" data-act="approve">אישור וביצוע</button><button class="btn ghost" data-act="reject">ביטול</button></div></section>` : ''}</div>
    <form id="ask"><input name="q" placeholder="מה תרצו לעשות?" autocomplete="off" required maxlength="1000"><button class="btn" ${busy ? 'disabled' : ''}>שליחה</button></form>`;
  },
  mounted() {
    // תצוגה מקדימה של עיצוב לפני אישור
    const theme = pending?.actions.find(a => a.table === 'profiles' && a.data.ui);
    if (theme) { const real = db.profile.ui; db.profile.ui = theme.data.ui; applyTheme(); db.profile.ui = real; }
    const form = $('#ask'); if (!form) return;
    form.onsubmit = guard(async e => { e.preventDefault(); await send(form.elements.q.value.trim()); });
    document.querySelectorAll('[data-idea]').forEach(b => b.onclick = guard(() => send(b.dataset.idea)));
    if (chat.length) $('.chat').lastElementChild?.scrollIntoView({ block: 'end' });
  },
  async approve() {
    const p = pending; if (!p) return; pending = null; render();
    try { await execute(p.summary, p.actions); chat.push({ role: 'assistant', text: '✓ בוצע. אפשר לבטל דרך "עוד > היסטוריית שינויים".' }); }
    catch (e) { chat.push({ role: 'assistant', text: 'הפעולה נכשלה והשינויים הוחזרו: ' + e.message, error: true }); }
    render();
  },
  reject() { pending = null; chat.push({ role: 'assistant', text: 'ההצעה בוטלה. לא בוצע שינוי.' }); render(); },
  consent() { try { localStorage.setItem(consentKey(), '1'); } catch {} render(); },
  async undo(id) {
    const c = db.changes.find(c => c.id === id); if (!c || c.undone) return;
    await revert(c.ops); await update('changes', id, { undone: true });
  },
  reset() { chat = []; pending = null; busy = false; },
  _test: { validate, execute },
};
})();
