export const BUCKETS = ["0-5", "6-10", "11+"];

export function oversString(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function runRate(runs, legalBalls) {
  if (!legalBalls) return 0;
  return Math.round((runs / (legalBalls / 6)) * 100) / 100;
}

export function runsBucket(runs) {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function predictionPoints(guess, actual) {
  if (guess === actual) return 10;
  const i = BUCKETS.indexOf(guess);
  const j = BUCKETS.indexOf(actual);
  if (i < 0 || j < 0) return 0;
  return Math.abs(i - j) === 1 ? 3 : 0;
}

export function aggregateInnings(balls) {
  let runs = 0;
  let wickets = 0;
  let legal = 0;
  const bat = new Map();
  const bowl = new Map();

  for (const b of balls) {
    runs += b.runs;
    if (b.is_legal) legal += 1;
    if (b.wicket_kind) wickets += 1;

    if (!bat.has(b.batsman)) bat.set(b.batsman, { name: b.batsman, runs: 0, balls: 0, fours: 0, sixes: 0 });
    const bt = bat.get(b.batsman);
    bt.runs += b.runs_off_bat;
    if (b.is_legal) bt.balls += 1;
    if (b.runs_off_bat === 4) bt.fours += 1;
    if (b.runs_off_bat === 6) bt.sixes += 1;

    if (!bowl.has(b.bowler)) bowl.set(b.bowler, { name: b.bowler, balls: 0, runs: 0, wickets: 0 });
    const bw = bowl.get(b.bowler);
    bw.runs += b.runs;
    if (b.is_legal) bw.balls += 1;
    if (b.wicket_kind && b.wicket_kind !== "run out") bw.wickets += 1;
  }

  const batters = [...bat.values()].sort((a, c) => c.runs - a.runs || a.name.localeCompare(c.name));
  return {
    runs,
    wickets,
    legal,
    overs: oversString(legal),
    runRate: runRate(runs, legal),
    batters,
    bowlers: [...bowl.values()],
    topScorer: batters[0] || null,
  };
}

export function overRuns(balls) {
  return balls.reduce((s, b) => s + b.runs, 0);
}

export function legalInOver(balls) {
  return balls.reduce((s, b) => s + (b.is_legal ? 1 : 0), 0);
}

export function publicBall(row, score) {
  return {
    type: "ball",
    seq: row.seq,
    matchId: row.match_id,
    sessionId: row.session_id,
    innings: row.innings,
    over: row.over_no,
    ball: row.ball_no,
    batsman: row.batsman,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    runs: row.runs,
    runsOffBat: row.runs_off_bat,
    extra: row.extra_type,
    extraRuns: row.extra_runs,
    isLegal: Boolean(row.is_legal),
    wicket: row.wicket_kind
      ? { kind: row.wicket_kind, playerOut: row.player_out }
      : null,
    commentary: row.commentary,
    score,
    ts: row.created_at,
  };
}

export function scoreFromInnings(agg, batting, bowling, target) {
  return {
    batting,
    bowling,
    runs: agg.runs,
    wickets: agg.wickets,
    overs: agg.overs,
    legalBalls: agg.legal,
    runRate: agg.runRate,
    target: target ?? null,
  };
}
