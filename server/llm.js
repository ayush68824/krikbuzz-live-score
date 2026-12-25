import { config } from "./config.js";

const COMMENTARY_SYS =
  "You write one line of live cricket commentary. Use only the delivery facts given. Do not invent scores, names, or records. No hashtags. Max 22 words.";

const ASK_SYS = `You answer cricket questions using ONLY the JSON facts provided.
If the facts do not contain the answer, say you cannot answer from the live data.
Never invent a number, player, or over. Quote numbers exactly as given.
If asked for opinions, keep them qualitative and do not fabricate stats.`;

const MOD_SYS =
  "Classify a cricket fan chat message. Reply with JSON only: {\"allow\": true} or {\"allow\": false, \"reason\": \"short\"}. Block hate, slurs, sexual content, threats, and personal abuse. Allow banter, slang, and cricket talk.";

const SUM_SYS =
  "Write a 2-sentence innings recap and exactly 3 highlights from the facts. JSON: {\"summary\":\"...\",\"highlights\":[\"\",\"\",\"\"]}. No invented stats.";

function provider() {
  if (config.groqKey) {
    return {
      url: "https://api.groq.com/openai/v1/chat/completions",
      headers: {
        Authorization: `Bearer ${config.groqKey}`,
        "Content-Type": "application/json",
      },
      body: (sys, user) => ({
        model: "llama-3.1-8b-instant",
        temperature: 0.4,
        max_tokens: 220,
        messages: [
          { role: "system", content: sys },
          { role: "user", content: user },
        ],
      }),
      parse: (j) => j.choices?.[0]?.message?.content?.trim() || "",
    };
  }
  if (config.openrouterKey) {
    return {
      url: "https://openrouter.ai/api/v1/chat/completions",
      headers: {
        Authorization: `Bearer ${config.openrouterKey}`,
        "Content-Type": "application/json",
      },
      body: (sys, user) => ({
        model: "meta-llama/llama-3.1-8b-instruct",
        temperature: 0.4,
        max_tokens: 220,
        messages: [
          { role: "system", content: sys },
          { role: "user", content: user },
        ],
      }),
      parse: (j) => j.choices?.[0]?.message?.content?.trim() || "",
    };
  }
  if (config.geminiKey) {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${config.geminiKey}`,
      headers: { "Content-Type": "application/json" },
      body: (sys, user) => ({
        systemInstruction: { parts: [{ text: sys }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 220 },
      }),
      parse: (j) => j.candidates?.[0]?.content?.parts?.map((p) => p.text).join("").trim() || "",
    };
  }
  return null;
}

async function complete(sys, user) {
  const p = provider();
  if (!p) return null;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 8000);
  try {
    const res = await fetch(p.url, {
      method: "POST",
      headers: p.headers,
      body: JSON.stringify(p.body(sys, user)),
      signal: ac.signal,
    });
    if (!res.ok) return null;
    const j = await res.json();
    return p.parse(j);
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export function fallbackCommentary(d) {
  const extra = d.extra_type ? ` ${d.extra_type}` : "";
  if (d.wicket_kind) {
    return `WICKET. ${d.player_out} ${d.wicket_kind}${d.wicket_kind === "caught" || d.wicket_kind === "bowled" || d.wicket_kind === "lbw" ? `, ${d.bowler}` : ""}.`;
  }
  if (d.runs_off_bat === 4) return `${d.batsman} drives ${d.bowler} through the infield for four.`;
  if (d.runs_off_bat === 6) return `${d.batsman} launches ${d.bowler} over the rope. Six.`;
  if (d.extra_type === "wd") return `Wide from ${d.bowler}. Extra${extra}.`;
  if (d.extra_type === "nb") return `No-ball, ${d.batsman} still picks up ${d.runs_off_bat}.`;
  if (d.runs === 0) return `Dot. ${d.bowler} to ${d.batsman}, nothing on it.`;
  return `${d.batsman} works ${d.bowler} for ${d.runs}.`;
}

export async function commentaryFor(d) {
  const facts = [
    `innings ${d.innings}`,
    `over ${d.over_no}.${d.ball_no}`,
    `${d.bowler} to ${d.batsman}`,
    `runs ${d.runs}`,
    `off the bat ${d.runs_off_bat}`,
    d.extra_type ? `extra ${d.extra_type} ${d.extra_runs}` : "no extra",
    d.wicket_kind ? `wicket ${d.wicket_kind} ${d.player_out}` : "not out",
  ].join("; ");
  const line = await complete(COMMENTARY_SYS, facts);
  if (!line) return fallbackCommentary(d);
  return line.replace(/\s+/g, " ").slice(0, 180);
}

export async function moderateChat(text) {
  const blocked = /\b(kill yourself|nigger|faggot|rape|child porn|suicide bomb)\b/i.test(text);
  if (blocked) return { allow: false, reason: "blocked" };
  const localAbuse = /\b(?:kill yourself|go die|n[i1]gg(?:er|a)|f[a@]gg?ot|rape|child\s*(?:porn|sex)|white power|heil hitler|terrorist|i(?:'| a)m going to kill you)\b/i;
  if (localAbuse.test(text)) return { allow: false, reason: "blocked" };
  const raw = await complete(MOD_SYS, text.slice(0, 400));
  if (!raw) return { allow: true };
  try {
    const json = JSON.parse(raw.replace(/```json|```/g, "").trim());
    if (json.allow === false) return { allow: false, reason: json.reason || "blocked" };
  } catch {
    if (/allow["']?\s*:\s*false/i.test(raw)) return { allow: false, reason: "blocked" };
  }
  return { allow: true };
}

function groundedAnswer(question, facts) {
  const q = question.toLowerCase();
  const inn = facts.innings || {};
  if (/top scorer|highest score|who's scoring|who is scoring|leading run/.test(q)) {
    if (!inn.topScorer) return "No batter has scored in this innings yet.";
    return `${inn.topScorer.name} is the top scorer with ${inn.topScorer.runs} (${inn.topScorer.balls}).`;
  }
  if (/score|how many runs|what's the total|current total/.test(q)) {
    return `${inn.batting || "Batting"} ${inn.runs}/${inn.wickets} in ${inn.overs} overs, RR ${inn.runRate}.`;
  }
  if (/wicket/.test(q) && /how many|count/.test(q)) {
    return `${inn.wickets} wicket(s) down this innings.`;
  }
  if (/run rate|rr\b/.test(q)) {
    return `Run rate is ${inn.runRate}.`;
  }
  if (/who is batting|striker|on strike/.test(q)) {
    if (!facts.striker) return "Strike pair is not in the stored data yet.";
    return `${facts.striker} is on strike, ${facts.nonStriker} at the other end. ${facts.bowler} is bowling.`;
  }
  if (/target/.test(q)) {
    if (facts.target == null) return "No target yet — first innings is in progress.";
    return `Target is ${facts.target}.`;
  }
  return null;
}

export async function answerQuestion(question, facts) {
  // Numerical and player-stat questions are answered deterministically from persisted facts.
  // Unsupported questions are refused rather than delegated to an unconstrained model.
  const direct = groundedAnswer(question, facts);
  if (direct) return direct;

  const q = question.toLowerCase();
  if (/summari[sz]e|what happened|recent action|last few balls/.test(q)) {
    const rows = Array.isArray(facts.lastBalls) ? facts.lastBalls : [];
    if (!rows.length) return "There are no stored deliveries to summarize yet.";
    const safeFacts = rows.map((b) => `${b.over}: ${b.batsman} faced ${b.bowler}; ${b.wicket ? `wicket (${b.wicket})` : `${b.runs} run(s)`}${b.extra ? `, ${b.extra}` : ""}.`).join("\n");
    const raw = await complete(ASK_SYS, `Summarize these stored deliveries in one or two sentences. Use no names or numbers other than those shown.\n${safeFacts}`);
    if (raw) {
      const knownNames = new Set(rows.flatMap((b) => [b.batsman, b.bowler]).filter(Boolean));
      const mentionedNames = raw.match(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/g) || [];
      const unknownName = mentionedNames.some((name) => !knownNames.has(name) && !["The", "There", "Wicket", "Over"].includes(name));
      const nums = raw.match(/\d+(?:\.\d+)?/g) || [];
      const allowedNums = new Set(rows.flatMap((b) => [String(b.runs), String(b.over), String(b.wicket ? 1 : 0)]));
      if (!unknownName && nums.every((n) => allowedNums.has(n))) return raw.slice(0, 500);
    }
    return rows.slice(-4).map((b) => `${b.over}: ${b.wicket ? `Wicket — ${b.wicket}.` : `${b.runs} run(s).`}`).join(" ");
  }
  return "I cannot answer that from the stored match data. I won't guess or invent match facts.";
}

export async function inningsSummary(facts) {
  const raw = await complete(SUM_SYS, JSON.stringify(facts));
  if (raw) {
    try {
      const json = JSON.parse(raw.replace(/```json|```/g, "").trim());
      if (json.summary && Array.isArray(json.highlights) && json.highlights.length === 3) {
        return {
          summary: String(json.summary).slice(0, 500),
          highlights: json.highlights.map(String).slice(0, 3).map((x) => x.slice(0, 180)),
        };
      }
    } catch {
      /* template below */
    }
  }
  const inn = facts.innings;
  const top = inn.topScorer;
  return {
    summary: `${inn.batting} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate}).${top ? ` ${top.name} led with ${top.runs}.` : ""}`,
    highlights: [
      top ? `Top score: ${top.name} ${top.runs} (${top.balls})` : "No individual scorecard yet",
      `${inn.wickets} wickets lost`,
      `Run rate ${inn.runRate}`,
    ],
  };
}

export function llmEnabled() {
  return Boolean(provider());
}
