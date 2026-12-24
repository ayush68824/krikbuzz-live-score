import { AUSTRALIA, INDIA, bowlingOrder } from "./squads.js";
import { legalInOver } from "./cricket.js";

const MAX_OVERS = 20;
const MAX_WICKETS = 10;

function pick(weights) {
  const total = weights.reduce((s, w) => s + w[1], 0);
  let r = Math.random() * total;
  for (const [k, w] of weights) {
    r -= w;
    if (r <= 0) return k;
  }
  return weights[0][0];
}

export function freshInnings(battingXi, bowlingXi) {
  const bowlers = bowlingOrder(bowlingXi);
  return {
    battingXi,
    bowlingXi,
    striker: battingXi[0],
    nonStriker: battingXi[1],
    nextBatter: 2,
    bowler: bowlers[0],
    bowlerIdx: 0,
    bowlers,
    over: 0,
    legalInOver: 0,
    wickets: 0,
    finished: false,
  };
}

export function rebuildInnings(battingXi, bowlingXi, balls) {
  const st = freshInnings(battingXi, bowlingXi);
  if (!balls.length) return st;
  for (const b of balls) applyBallToState(st, b);
  return st;
}

function applyBallToState(st, b) {
  st.striker = b.batsman;
  st.nonStriker = b.non_striker;
  st.bowler = b.bowler;
  st.over = b.over_no;
  if (b.is_legal) st.legalInOver = b.ball_no;
  if (b.wicket_kind) {
    st.wickets += 1;
    const out = b.player_out || b.batsman;
    const incoming = st.battingXi[st.nextBatter] || null;
    st.nextBatter += 1;
    if (out === st.striker) st.striker = incoming;
    else if (out === st.nonStriker) st.nonStriker = incoming;
    if (!st.striker || !st.nonStriker) st.finished = true;
  }
  if (b.runs % 2 === 1) swapStrike(st);
  if (b.is_legal && b.ball_no === 6) {
    st.over += 1;
    st.legalInOver = 0;
    swapStrike(st);
    st.bowlerIdx = (st.bowlerIdx + 1) % st.bowlers.length;
    st.bowler = st.bowlers[st.bowlerIdx];
    if (st.over >= MAX_OVERS) st.finished = true;
  }
  if (st.wickets >= MAX_WICKETS) st.finished = true;
}

function swapStrike(st) {
  const t = st.striker;
  st.striker = st.nonStriker;
  st.nonStriker = t;
}

export function rollDelivery(st, pressure) {
  const wicketW = 3 + pressure * 4 + st.wickets * 0.4;
  const sixW = st.over >= 16 ? 10 : 5;
  const fourW = st.over >= 16 ? 16 : 11;
  const kind = pick([
    ["dot", 26],
    ["1", 30],
    ["2", 9],
    ["3", 1.5],
    ["4", fourW],
    ["6", sixW],
    ["wd", 3.5],
    ["nb", 1.5],
    ["w", wicketW],
  ]);

  let runsOffBat = 0;
  let extraType = null;
  let extraRuns = 0;
  let isLegal = 1;
  let wicketKind = null;
  let playerOut = null;
  let runs = 0;

  if (kind === "wd") {
    isLegal = 0;
    extraType = "wd";
    extraRuns = 1;
    runs = 1;
  } else if (kind === "nb") {
    isLegal = 0;
    extraType = "nb";
    extraRuns = 1;
    runsOffBat = pick([[0, 5], [1, 4], [4, 2], [6, 1]]);
    runs = 1 + runsOffBat;
  } else if (kind === "w") {
    isLegal = 1;
    const modes = ["bowled", "caught", "lbw", "run out", "stumped"];
    wicketKind = modes[Math.floor(Math.random() * modes.length)];
    playerOut = wicketKind === "run out" && Math.random() < 0.35 ? st.nonStriker : st.striker;
    runsOffBat = wicketKind === "caught" && Math.random() < 0.15 ? 1 : 0;
    runs = runsOffBat;
  } else {
    // The simulator's "dot" outcome is a legal delivery with zero runs.
    // Number("dot") would produce NaN and violate balls.runs NOT NULL.
    runsOffBat = kind === "dot" ? 0 : Number(kind);
    runs = runsOffBat;
    isLegal = 1;
  }

  const ballNo = isLegal ? st.legalInOver + 1 : st.legalInOver;
  return {
    over_no: st.over,
    ball_no: Math.max(ballNo, 0),
    batsman: st.striker,
    non_striker: st.nonStriker,
    bowler: st.bowler,
    runs,
    runs_off_bat: runsOffBat,
    extra_type: extraType,
    extra_runs: extraRuns,
    is_legal: isLegal,
    wicket_kind: wicketKind,
    player_out: playerOut,
  };
}

export function xiFor(team) {
  return team === "IND" ? INDIA : AUSTRALIA;
}

export { MAX_OVERS, MAX_WICKETS, legalInOver };
