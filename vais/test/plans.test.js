// Abo-Pläne: Normalisieren, Ablauf (Europe/Berlin), Enddatum-Hilfen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePlan, planOf, grantedPlanOf, planExpired, planUntilOf, endOfDayBerlin, canUseApexBot, KEY_LIMITS } from '../src/plans.js';

const berlinYmd = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' });

test('endOfDayBerlin ist der letzte Moment des Kalendertags in Berlin', () => {
  const end = endOfDayBerlin('2026-12-15');
  assert.ok(end);
  assert.equal(berlinYmd(end), '2026-12-15');
  assert.equal(berlinYmd(end + 1), '2026-12-16');
  assert.equal(endOfDayBerlin('2026-02-31'), null);
  assert.equal(endOfDayBerlin('nope'), null);
  const summer = endOfDayBerlin('2026-07-01');
  assert.equal(berlinYmd(summer), '2026-07-01');
  assert.equal(berlinYmd(summer + 1), '2026-07-02');
});

test('planOf: abgelaufenes Abo gilt als Free, ohne Datum bleibt der Plan', () => {
  assert.equal(normalizePlan('PLUS'), 'plus');
  assert.equal(normalizePlan('nope'), 'free');
  assert.equal(planOf({}), 'free');
  assert.equal(planOf({ plan: 'pro' }), 'pro');
  assert.equal(KEY_LIMITS.ultra, 20);
  const until = Date.now() + 60_000;
  assert.equal(planOf({ plan: 'plus', plan_until: until }), 'plus');
  assert.equal(planExpired({ plan: 'plus', plan_until: until }), false);
  const past = Date.now() - 1000;
  assert.equal(grantedPlanOf({ plan: 'plus', plan_until: past }), 'plus');
  assert.equal(planOf({ plan: 'plus', plan_until: past }), 'free');
  assert.equal(planExpired({ plan: 'plus', plan_until: past }), true);
  assert.equal(planUntilOf({ plan_until: past }), past);
  assert.equal(canUseApexBot({ plan: 'pro' }), true);
  // ApeX Bot ist kostenlos
  assert.equal(canUseApexBot({ plan: 'plus', plan_until: past }), true);
  assert.equal(canUseApexBot({ plan: 'free' }), true);
  assert.equal(canUseApexBot(null), false);
});
