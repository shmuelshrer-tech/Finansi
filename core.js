// חישובים טהורים (ללא DOM) - נבדקים בנפרד
(function (g) {
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (a, f) => r2(a.reduce((s, x) => s + Number(f ? f(x) : x.amount), 0));
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const mins = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
function shiftHours(s) {
  let d = mins(s.end_time) - mins(s.start_time);
  if (d <= 0) d += 1440; // משמרת לילה
  return Math.max(0, d - Number(s.break_minutes || 0)) / 60;
}
const shiftPay = s => r2(shiftHours(s) * Number(s.hourly_rate));
function nextDate(date, freq, anchor) {
  const [y, m, d] = date.split('-').map(Number);
  if (freq === 'weekly') return iso(new Date(y, m - 1, d + 7));
  const step = { monthly: 1, bimonthly: 2, yearly: 12 }[freq];
  if (!step) return date;
  const last = new Date(y, m - 1 + step + 1, 0).getDate();
  return iso(new Date(y, m - 1 + step, Math.min(anchor || d, last)));
}
// כל התקבולים בפועל: הכנסות + משמרות ששולמו
const received = db => db.incomes.concat(db.shifts.filter(s => s.paid).map(s => ({ amount: shiftPay(s), date: s.paid_date || s.date, category: 'משכורת' })));
const inRange = (a, from, to) => a.filter(x => (!from || x.date >= from) && (!to || x.date <= to));
const goalSaved = (db, id) => sum(db.goal_entries.filter(e => e.goal_id === id));
const debtLeft = (db, d) => r2(Number(d.principal) - sum(db.debt_entries.filter(e => e.debt_id === d.id)));
function totals(db, from, to) {
  const inc = sum(inRange(received(db), from, to)), exp = sum(inRange(db.expenses, from, to));
  const saved = sum(inRange(db.goal_entries, from, to)), repaid = sum(inRange(db.debt_entries, from, to));
  return { inc, exp, saved, repaid, net: r2(inc - exp), cash: r2(inc - exp - saved - repaid) };
}
function summary(db) {
  const month = today().slice(0, 7);
  const m = totals(db, month + '-01', month + '-31'), all = totals(db);
  const owed = sum(db.debts, d => Math.max(0, debtLeft(db, d)));
  const soon = iso(new Date(Date.now() + 30 * 864e5));
  const upcoming = db.recurring.filter(r => r.active && r.next_date <= soon).sort((a, b) => a.next_date.localeCompare(b.next_date));
  return { month: m, balance: all.cash, savings: all.saved, owed, upcoming, upcomingTotal: sum(upcoming),
    unpaid: sum(db.shifts.filter(s => !s.paid), shiftPay) };
}
function lastMonths(db, n) {
  const out = [], now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1), k = iso(d).slice(0, 7);
    out.push({ key: k, label: `${d.getMonth() + 1}/${String(d.getFullYear()).slice(2)}`, ...totals(db, k + '-01', k + '-31') });
  }
  return out;
}
function byCategory(list) {
  const m = {}; list.forEach(x => m[x.category] = r2((m[x.category] || 0) + Number(x.amount)));
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
}
function weekStart(date) { const [y, m, d] = date.split('-').map(Number); const x = new Date(y, m - 1, d); x.setDate(d - x.getDay()); return iso(x); }
function addDays(date, n) { const [y, m, d] = date.split('-').map(Number); return iso(new Date(y, m - 1, d + n)); }
const api = { addDays, r2, sum, iso, today, shiftHours, shiftPay, nextDate, received, inRange, goalSaved, debtLeft, totals, summary, lastMonths, byCategory, weekStart };
g.Core = api; if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
