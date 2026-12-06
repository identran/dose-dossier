// The curve model (site/js/pk.js) against what the figure promises the player: the profile peaks
// at the label Cmax at the label Tmax, and the arcs at Cmax/2, /4 and /8 end one half-life apart.
//   npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { makeCurve, sampleTimes, MIN_KA_KE } from '../site/js/pk.js';
import { arcGaps, checkArcs, validatePk, createContext, ARC_TOLERANCE } from '../tools/lib/validate.mjs';

const DIR = new URL('../data/dossiers/', import.meta.url);
const dossiers = readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(new URL(f, DIR), 'utf8')));
const absorption = dossiers.filter(d => d.pk.model === 'absorption');
// ke * Tmax above which absorption is held at MIN_KA_KE * ke and starts after a lag.
const LAG_FROM = Math.log(MIN_KA_KE) / (MIN_KA_KE - 1);
const keTmax = pk => (Math.LN2 / pk.halfLifeH) * pk.tmaxH;

test('every dossier peaks at its label Cmax at its label Tmax', () => {
  assert.ok(dossiers.length > 0);
  for (const d of dossiers) {
    const curve = makeCurve(d.pk);
    const peak = curve.model === 'bolus' ? 0 : curve.tmax;
    assert.ok(Math.abs(curve.c(peak) / curve.cmax - 1) < 1e-9, `${d.id}: C(Tmax) is ${curve.c(peak)}, not ${curve.cmax}`);
    let max = 0;
    for (let i = 0; i <= 4000; i++) max = Math.max(max, curve.c((curve.span * i) / 4000));
    assert.ok(max <= curve.cmax * (1 + 1e-9), `${d.id}: the profile rises to ${max / curve.cmax} of Cmax`);
  }
});

test('every dossier draws its arcs one half-life apart', () => {
  for (const d of dossiers) {
    const gaps = arcGaps(makeCurve(d.pk));
    for (const g of gaps) assert.ok(Math.abs(g - 1) <= ARC_TOLERANCE, `${d.id}: arcs ${gaps.map(x => x.toFixed(3)).join(', ')} half-lives apart`);
  }
});

test('bolus and infusion declines are exactly one half-life per arc', () => {
  for (const pk of [{ model: 'bolus', tmaxH: 0, halfLifeH: 2 }, { model: 'infusion', tmaxH: 1, halfLifeH: 3 }]) {
    for (const g of arcGaps(makeCurve(pk))) assert.ok(Math.abs(g - 1) < 1e-6, `${pk.model}: ${g}`);
  }
});

test('the arc check fails a curve that declines more slowly than its half-life', () => {
  // The transit (gamma) form the model used before: same Tmax and Cmax, slope n/t - ke after the peak.
  const tmax = 1.75;
  const halfLife = 0.75;
  const ke = Math.LN2 / halfLife;
  const n = ke * tmax;
  const slow = { model: 'absorption', tmax, cmax: 1, halfLife, span: 8, c: t => (t <= 0 ? 0 : Math.pow(t / tmax, n) * Math.exp(n - ke * t)) };
  assert.ok(arcGaps(slow).some(g => Math.abs(g - 1) > ARC_TOLERANCE));
  const ctx = createContext();
  checkArcs(ctx, 'slow', slow);
  assert.equal(ctx.errors.length, 2, ctx.errors.join('\n'));
  assert.match(ctx.errors[0], /Cmax\/2 to Cmax\/4 arcs end 1\.639 half-lives apart, 63\.9% off/);
  assert.match(ctx.errors[0], /site\/js\/pk\.js is at fault/);
});

test('the build check fails a span that cuts the last arc short, and only then', () => {
  const d = absorption.find(x => x.pk.spanH === undefined);
  const cmax8 = d.pk.tmaxH + 3 * d.pk.halfLifeH; // Cmax/8 comes at least three half-lives after the peak
  const short = { ...d.pk, spanH: Math.max(2 * d.pk.tmaxH, d.pk.tmaxH + 1.5 * d.pk.halfLifeH) };
  assert.ok(short.spanH < cmax8);
  const ctx = createContext();
  validatePk(ctx, d.id, short);
  assert.equal(ctx.errors.length, 1, ctx.errors.join('\n'));
  assert.match(ctx.errors[0], /last half-life arc is cut short; make "pk\.spanH" at least \d+ h/);
  const fine = createContext();
  validatePk(fine, d.id, d.pk);
  assert.deepEqual(fine.errors, []);
});

test('an out-of-range number gets only its range error', () => {
  const d = absorption[0];
  for (const bad of [{ tmaxH: 1e-300 }, { tmaxH: 1e300 }, { halfLifeH: 1e-300 }, { halfLifeH: 1e300 }]) {
    const ctx = createContext();
    validatePk(ctx, d.id, { ...d.pk, ...bad });
    assert.equal(ctx.errors.length, 1, ctx.errors.join('\n'));
    assert.match(ctx.errors[0], /outside the plausible range/);
  }
});

test('only slow-absorbing products get a lag, and nothing is absorbed before it', () => {
  let lagged = 0;
  for (const d of absorption) {
    const curve = makeCurve(d.pk);
    if (keTmax(d.pk) > LAG_FROM) {
      lagged++;
      assert.ok(curve.tlag > 0 && curve.tlag < curve.tmax, `${d.id}: tlag ${curve.tlag}`);
      assert.equal(curve.c(curve.tlag), 0, d.id);
      assert.equal(curve.c(curve.tlag / 2), 0, d.id);
      assert.ok(curve.c(curve.tlag + 1e-3 * (curve.tmax - curve.tlag)) > 0, d.id);
    } else {
      assert.equal(curve.tlag, 0, d.id);
    }
  }
  assert.ok(lagged > 0, 'no dossier exercises the lag');
});

test('the curve has no jump where the lag begins to apply', () => {
  const halfLifeH = 4;
  const at = (LAG_FROM * halfLifeH) / Math.LN2;
  const below = makeCurve({ model: 'absorption', tmaxH: at * (1 - 1e-6), halfLifeH, cmax: 100, unit: 'ng/mL' });
  const above = makeCurve({ model: 'absorption', tmaxH: at * (1 + 1e-6), halfLifeH, cmax: 100, unit: 'ng/mL' });
  assert.equal(below.tlag, 0);
  assert.ok(above.tlag > 0 && above.tlag < 1e-4);
  for (let i = 1; i <= 200; i++) {
    const t = (below.span * i) / 200;
    assert.ok(Math.abs(below.c(t) - above.c(t)) < 1e-3, `t = ${t}: ${below.c(t)} vs ${above.c(t)}`);
  }
});

test('the rise sample falls on the rise, after any lag', () => {
  for (const d of absorption) {
    const curve = makeCurve(d.pk);
    const times = sampleTimes(curve, 8);
    assert.equal(times.length, 8, d.id);
    if (times[2] !== curve.tmax) continue; // the rise is too short to show on this dial: no rise sample
    const c = curve.c(times[1]);
    assert.ok(times[1] > curve.tlag && times[1] < curve.tmax, `${d.id}: rise sample at ${times[1]} h`);
    assert.ok(c > 0 && c < curve.cmax, `${d.id}: rise sample at ${c / curve.cmax} of Cmax`);
  }
});
