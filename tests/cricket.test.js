import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateInnings, legalInOver, overRuns, oversString, predictionPoints, runRate, runsBucket } from '../server/cricket.js';
import { freshInnings, rollDelivery, rebuildInnings } from '../server/engine.js';
import { INDIA, AUSTRALIA } from '../server/squads.js';

test('overs count legal deliveries only', () => {
  assert.equal(oversString(0), '0.0');
  assert.equal(oversString(7), '1.1');
  assert.equal(oversString(120), '20.0');
});

test('run rate uses legal balls only', () => {
  assert.equal(runRate(12, 6), 12);
  assert.equal(runRate(0, 0), 0);
});

test('run buckets and prediction points follow scoring contract', () => {
  assert.equal(runsBucket(5), '0-5');
  assert.equal(runsBucket(6), '6-10');
  assert.equal(runsBucket(11), '11+');
  assert.equal(predictionPoints('6-10', '6-10'), 10);
  assert.equal(predictionPoints('0-5', '6-10'), 3);
  assert.equal(predictionPoints('0-5', '11+'), 0);
});

test('innings aggregates include wides in team score but not legal balls', () => {
  const rows = [
    { batsman:'A Batter', bowler:'B Bowler', runs:4, runs_off_bat:4, is_legal:1, wicket_kind:null },
    { batsman:'A Batter', bowler:'B Bowler', runs:1, runs_off_bat:0, is_legal:0, wicket_kind:null, extra_type:'wd' },
    { batsman:'A Batter', bowler:'B Bowler', runs:0, runs_off_bat:0, is_legal:1, wicket_kind:'bowled' },
  ];
  const a = aggregateInnings(rows);
  assert.equal(a.runs, 5);
  assert.equal(a.wickets, 1);
  assert.equal(a.legal, 2);
  assert.equal(a.overs, '0.2');
  assert.equal(overRuns(rows), 5);
  assert.equal(legalInOver(rows), 2);
});

test('simulator produces valid delivery records and can hydrate persisted balls', () => {
  const st = freshInnings(INDIA, AUSTRALIA);
  const d = rollDelivery(st, 0.4);
  assert.ok(d.batsman);
  assert.ok(d.bowler);
  assert.ok(d.runs >= 0);
  assert.ok([0,1].includes(d.is_legal));
  const hydrated = rebuildInnings(INDIA, AUSTRALIA, []);
  assert.equal(hydrated.striker, INDIA[0]);
  assert.equal(hydrated.nonStriker, INDIA[1]);
});

test('simulator never emits NaN or missing run values (including dot balls)', () => {
  const st = freshInnings(INDIA, AUSTRALIA);
  for (let i = 0; i < 5000; i += 1) {
    const d = rollDelivery(st, 0.4);
    assert.equal(Number.isFinite(d.runs), true, `invalid runs at delivery ${i}`);
    assert.equal(Number.isFinite(d.runs_off_bat), true, `invalid runs_off_bat at delivery ${i}`);
    assert.ok(d.runs >= 0);
    assert.ok(d.runs_off_bat >= 0);
    assert.ok([0, 1].includes(d.is_legal));
  }
});
