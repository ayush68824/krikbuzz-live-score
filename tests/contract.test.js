import test from 'node:test';
import assert from 'node:assert/strict';
import { publicBall } from '../server/cricket.js';

test('ball payload uses required realtime contract fields', () => {
  const ball = publicBall({
    seq: 17, match_id: 'demo', session_id: 1, innings: 1, over_no: 2, ball_no: 3,
    batsman: 'V Kohli', non_striker: 'S Gill', bowler: 'P Cummins', runs: 4,
    runs_off_bat: 4, extra_type: null, extra_runs: 0, is_legal: 1,
    wicket_kind: null, player_out: null, commentary: 'Driven for four', created_at: 123,
  }, { runs: 21, wickets: 0, overs: '2.3', runRate: 9 });
  assert.equal(ball.type, 'ball');
  assert.equal(ball.seq, 17);
  assert.equal(ball.matchId, 'demo');
  assert.equal(ball.score.runs, 21);
  assert.equal(ball.isLegal, true);
});
