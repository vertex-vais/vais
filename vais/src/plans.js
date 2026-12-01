// Abo-Pläne. Premium ist noch eine Demo (Kauf ändert nichts von allein).
// Der Plan steht in users.plan und kann im Admin-Bereich gesetzt werden
// (optional mit Enddatum users.plan_until). Nach Ablauf gilt wieder Free.
// Free = 2 Keys, Plus = 5, Pro = 10, Ultra = 20. Cursor-Keys zählen nicht.
import { isAdmin } from './config.js';

export const PLAN_IDS = ['free', 'plus', 'pro', 'ultra'];
export const PLAN_LABELS = { free: 'Free', plus: 'Plus', pro: 'Pro', ultra: 'Ultra' };
export const KEY_LIMITS = { free: 2, plus: 5, pro: 10, ultra: 20 };
export const DEFAULT_PLAN = 'free';
export const PLAN_TZ = 'Europe/Berlin';

export function normalizePlan(value) {
  const p = String(value ?? '').trim().toLowerCase();
  return PLAN_IDS.includes(p) ? p : DEFAULT_PLAN;
}

function berlinYmd(ms) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: PLAN_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

// Letzter Moment (ms) des Kalendertags in Europe/Berlin. Ungültiges Datum → null.
export function endOfDayBerlin(ymd) {
  const s = String(ymd ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [Y, M, D] = s.split('-').map(Number);
  let lo = Date.UTC(Y, M - 1, D - 1, 0, 0, 0, 0);
  let hi = Date.UTC(Y, M - 1, D + 2, 0, 0, 0, 0);
  let last = null;
  while (lo <= hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (berlinYmd(mid) <= s) { last = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  if (last == null || berlinYmd(last) !== s) return null;
  return last;
}

export function planUntilOf(user) {
  const n = Number(user?.plan_until);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function planExpired(user, now = Date.now()) {
  const until = planUntilOf(user);
  return !!(until && until < now);
}

export function grantedPlanOf(user) {
  return normalizePlan(user?.plan);
}

export function planOf(user, now = Date.now()) {
  const granted = grantedPlanOf(user);
  if (granted === 'free') return 'free';
  if (planExpired(user, now)) return 'free';
  return granted;
}

// ApeX Bot (Desktop): Plus und höher, Admins immer.
export function canUseApexBot(user, now = Date.now()) {
  if (!user) return false;
  if (isAdmin(user)) return true;
  return planOf(user, now) !== 'free';
}

export function planPublic(user, now = Date.now()) {
  const grantedPlan = grantedPlanOf(user);
  const planUntil = planUntilOf(user);
  const expired = planExpired(user, now);
  const plan = planOf(user, now);
  return { plan, grantedPlan, planUntil, expired, apexBot: canUseApexBot(user, now), limits: KEY_LIMITS };
}
