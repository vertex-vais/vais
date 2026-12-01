// Abo-Pläne. Premium ist noch eine Demo (Kauf ändert nichts von allein).
// Der Plan steht in users.plan und kann im Admin-Bereich gesetzt werden.
// Free = 2 Keys, Plus = 5, Pro = 10, Ultra = 20. Cursor-Keys zählen nicht.
import { isAdmin } from './config.js';

export const PLAN_IDS = ['free', 'plus', 'pro', 'ultra'];
export const KEY_LIMITS = { free: 2, plus: 5, pro: 10, ultra: 20 };
export const DEFAULT_PLAN = 'free';

export function normalizePlan(value) {
  const p = String(value ?? '').trim().toLowerCase();
  return PLAN_IDS.includes(p) ? p : DEFAULT_PLAN;
}

export function planOf(user) {
  return normalizePlan(user?.plan);
}

// ApeX Bot (Desktop): Plus und höher, Admins immer.
export function canUseApexBot(user) {
  if (!user) return false;
  if (isAdmin(user)) return true;
  return planOf(user) !== 'free';
}

export function planPublic(user) {
  const plan = planOf(user);
  return { plan, apexBot: canUseApexBot(user), limits: KEY_LIMITS };
}
