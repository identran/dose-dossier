// Players can replay any earlier day (?day=N), so a day must not be redrawn by accident. This test
// compares what every scheduled day draws (span, period, sample times and the profile) with
// test/curves.snapshot.json. After an intended change to site/js/pk.js or to a dossier's pk, check
// the days the failure lists (a day up to today has already been played), then rewrite the snapshot:
//   UPDATE_SNAPSHOT=1 npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { makeCurve, sampleTimes } from '../site/js/pk.js';
import { calendarDay } from '../site/js/game.js';

const ROOT = new URL('../', import.meta.url);
const FILE = new URL('test/curves.snapshot.json', ROOT);
const schedule = JSON.parse(readFileSync(new URL('data/schedule.json', ROOT), 'utf8'));

function drawing(id) {
  const { pk } = JSON.parse(readFileSync(new URL(`data/dossiers/${id}.json`, ROOT), 'utf8'));
  const curve = makeCurve(pk);
  const times = sampleTimes(curve, 8);
  const grid = Array.from({ length: 25 }, (_, i) => (curve.span * i) / 24);
  return { id, span: curve.span, period: curve.period, times, samples: times.map(curve.c), profile: grid.map(curve.c) };
}

const same = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b)));
const sameDrawing = (a, b) => !!b && a.id === b.id && same(a.span, b.span) && same(a.period, b.period)
  && ['times', 'samples', 'profile'].every(k => a[k].length === b[k].length && a[k].every((v, i) => same(v, b[k][i])));

test('no scheduled day draws differently from test/curves.snapshot.json', () => {
  const now = schedule.days.map(drawing);
  if (process.env.UPDATE_SNAPSHOT) {
    writeFileSync(FILE, `[\n${now.map(d => JSON.stringify(d)).join(',\n')}\n]\n`);
    return;
  }
  const saved = JSON.parse(readFileSync(FILE, 'utf8'));
  const today = calendarDay(schedule.epoch);
  const changed = now.map((d, i) => ({ day: i + 1, d })).filter(({ d, day }) => !sameDrawing(d, saved[day - 1]));
  const list = changed.map(({ day, d }) => `day ${day} (${d.id})${day <= today ? ', already played' : ''}`);
  assert.equal(saved.length, now.length, 'the snapshot covers a different number of days than data/schedule.json');
  assert.equal(changed.length, 0, `these days now draw differently: ${list.join('; ')}. If that is intended, run UPDATE_SNAPSHOT=1 npm test`);
});
