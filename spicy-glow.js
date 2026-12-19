// NAME: SpicyGlow
// AUTHOR: SpicyGlow contributors
// DESCRIPTION: A fullscreen conversation in sync with the current track.
// VERSION: 1.2.0
// https://github.com/Damndeepak/SpicyGlow · MIT
(() => {
  "use strict";

  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const stamp = (m, s, f = "") => (+m * 60 + +s) * 1000 + +f.padEnd(3, "0");
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined,{granularity:"grapheme"}) : null;
  const graphemes = text => segmenter ? [...segmenter.segment(text)].map(x => x.segment) : Array.from(text);
  const ease = x => { x = clamp(x,0,1); return x * x * (3 - 2 * x); };
  // Original Spicy Lyrics V11 travel: advance, hold, recoil, advance.
  function phaseTravel(f, energy = .5) {
    f = clamp(f,0,1); energy = clamp(energy,0,1);
    const hit = .23 + .14 * (1 - energy), hold = hit + .15;
    const forward = .66 + .17 * energy, recoil = .085 + .13 * energy;
    if (f < hit) return forward * ease(f / hit);
    if (f < hold) return forward;
    if (f < .69) return forward - recoil * ease((f - hold) / (.69 - hold));
    return forward - recoil + (1 - forward + recoil) * ease((f - .69) / .31);
  }
  function letterCues(words,end) {
    const out = [];
    words.forEach(({at,word},i) => {
      const next = Math.min(end,words[i+1]?.at ?? end), letters = graphemes(word.trim());
      const step = Math.min(42,Math.max(0,next-at)*.75/Math.max(1,letters.length-1));
      letters.forEach((letter,j) => out.push({at:at+j*step,letter}));
    });
    return out;
  }
  // The rightmost cue at or before the playhead. Seeking never needs a replay.
  function indexAt(cues, ms) {
    let lo = 0, hi = cues.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cues[mid].at <= ms) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1;
  }

  // Enhanced LRC uses <mm:ss.xx> before a word. Ordinary LRC has one or
  // more [mm:ss.xx] markers per line. A trailing time is a word end.
  function parseLRC(input) {
    const offset = Number(input.match(/\[offset:\s*([+-]?\d+)\s*\]/i)?.[1] || 0);
    const rows = [];
    for (const line of input.split(/\r?\n/)) {
      const heads = [...line.matchAll(/\[(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g)];
      if (!heads.length) continue;
      const last = heads[heads.length - 1];
      const body = line.slice(last.index + last[0].length).trim();
      const marks = [...body.matchAll(/<(\d{1,3}):([0-5]?\d)(?:\.(\d{1,3}))?>/g)];
      const begin = stamp(...heads[0].slice(1));
      const tokens = [];
      let end = 0;
      if (marks.length) {
        if (marks[0].index) tokens.push({ at: begin, word: body.slice(0, marks[0].index) });
        marks.forEach((mark, i) => {
          const at = stamp(...mark.slice(1));
          const word = body.slice(mark.index + mark[0].length, marks[i + 1]?.index);
          if (word.trim()) tokens.push({ at, word });
          else if (i === marks.length - 1) end = at;
        });
      }
      for (const h of heads) {
        const base = stamp(...h.slice(1));
        const delta = base - begin - offset;
        rows.push({
          at: Math.max(0, base - offset),
          text: marks.length ? tokens.map(t => t.word).join("").trim() : body,
          tokens: tokens.map(t => ({ at: Math.max(0, t.at + delta), word: t.word })),
          end: end ? end + delta : 0
        });
      }
    }
    return rows;
  }

  function spotifyRows(response) {
    const lyrics = response?.lyrics;
    if (!/^(LINE|SYLLABLE|WORD)_SYNCED$/.test(lyrics?.syncType) || !Array.isArray(lyrics.lines)) return [];
    return lyrics.lines.map(l => ({
      at: Number(l.startTimeMs), text: String(l.words || ""), end: Number(l.endTimeMs) || 0,
      tokens: Array.isArray(l.syllables) ? l.syllables.map(s => ({
        at: Number(s.startTimeMs), word: String(s.text || s.words || "")
      })) : []
    }));
  }

  function matchesRecording(result, meta, seconds) {
    const key = x => String(x ?? "").normalize("NFKC").trim().replace(/\s+/gu," ").toLowerCase();
    return !!key(meta.title) && !!key(meta.artist_name) &&
      key(result?.trackName) === key(meta.title) && key(result?.artistName) === key(meta.artist_name) &&
      (!key(meta.album_title) || key(result?.albumName) === key(meta.album_title)) &&
      typeof result?.duration === "number" && Number.isFinite(result.duration) &&
      Math.abs(result.duration - seconds) <= 2;
  }

  function estimate(text, start, span) {
    let chunks = text.match(/\S+\s*/gu) || [];
    if (chunks.length === 1 && /[\u3040-\u30ff\u3400-\u9fff]/.test(text)) chunks = graphemes(text);
    const weights = chunks.map(c => 1 + Math.min(8, c.trim().length) * .09 + (/[.,!?]\s*$/u.test(c) ? .4 : 0));
    const sum = weights.reduce((a, b) => a + b, 0);
    let cursor = start;
    return chunks.map((word, i) => {
      const at = Math.round(cursor);
      cursor += weights[i] * Math.min(650, span * .92 / sum);
      return { at, word };
    });
  }

  function timeline(rows, duration = 0) {
    const sorted = rows.filter(r => Number.isFinite(r.at) && r.at >= 0).sort((a, b) => a.at - b.at);
    const out = [];
    let count = 0;
    for (let i = 0; i < sorted.length; i++) {
      const r = sorted[i], text = r.text.trim();
      if (!text || /^[♪♫\s]+$/u.test(text)) {
        if (out.length && out[out.length - 1].at < r.at) out.push({ at: r.at, rest: true });
        continue;
      }
      if (out.at(-1)?.at === r.at && out.at(-1).rest) out.pop();
      if (out.at(-1)?.at === r.at) continue;
      let j = i + 1;
      while (sorted[j]?.at === r.at) j++;
      const next = sorted[j]?.at ?? (duration > r.at ? duration : r.at + 3500);
      const timed = r.tokens?.length > 0 && r.tokens.every((t, k, a) =>
        Number.isFinite(t.at) && t.at >= r.at - 150 && t.at < next && (!k || t.at >= a[k - 1].at)
      ) && r.tokens.map(t => t.word).join("").trim() === text;
      const end = r.end > r.at ? Math.min(next, r.end) : next;
      const words = timed ? r.tokens : estimate(text, r.at, Math.min(8500, end - r.at));
      out.push({ at: r.at, text, words, letters:letterCues(words,end), timed: !!timed, n: count++ });
    }
    // Anchor the sequence on the first matching phrase, even when a
    // recording includes extra vocal lines before the conversation.
    const anchor = out.find(l => !l.rest && /\b(broke my heart|central park|new york)\b/i.test(l.text));
    if (anchor) {
      for (const l of out) if (!l.rest) l.phase = ((l.n - anchor.n + 2) % 6 + 6) % 6;
    }
    return out;
  }

  function kind(line, mode) {
    if (!line || line.rest) return "rest";
    if (mode === "map") return "map";
    const phase = mode === "mixed" ? (line.phase ?? line.n % 6) : line.n;
    if (mode === "mixed" && phase === 2) return "map";
    return phase % 2 === 0 ? "in" : "out";
  }

  function threadRows(lines,index,mode) {
    const line = lines[index], type = kind(line,mode);
    if (type === "rest") return [];
    const rows = [{line,type,index}];
    const limit = mode === "mixed" ? 3 : mode === "chat" ? 2 : 1;
    for (let j=index-1; j>=0 && rows.length<limit; j--) {
      const prev = lines[j], previousType = kind(prev,mode);
      if (previousType === "rest" || line.at-prev.at>=12500) break;
      rows.unshift({line:prev,type:previousType,index:j});
    }
    return rows;
  }
  function coverPose(pos,enabled=true) {
    if (!enabled) return [0,0,1,1.21];
    const t=Math.max(0,pos)/1000;
    const breath=1.026+.014*Math.sin(t*Math.PI/13);
    return [1.25*Math.sin(t*Math.PI/27),.86*Math.sin(t*Math.PI/19),breath,breath*1.21];
  }

  if (typeof window === "undefined") {
    if (typeof module !== "undefined") module.exports = { indexAt, parseLRC, spotifyRows, estimate, timeline, kind, phaseTravel, letterCues, graphemes, matchesRecording, threadRows, coverPose };
    return;
  }
  if (window !== window.top || window.__spicyGlowV1) return;
  window.__spicyGlowV1 = true;
  const KEY = "spicyGlow.settings.v1";
  const defaults = { mode: "mixed", glow: 76, shade: 23, offset: 0, timeline: true,
    clock: true, intro: true, rail: true, reduce: false, lrclib: false, accent: "ice" };
  const opts = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
    for (const key in defaults) if (typeof saved?.[key] === typeof defaults[key]) opts[key] = saved[key];
  } catch {}
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const motion = () => !(reduced.matches || opts.reduce);
  const css = `

:host {
  all: initial !important; position: fixed !important; inset: 0 !important;
  display: block !important; z-index: 2147483647 !important;
  -webkit-app-region: no-drag !important; color-scheme: dark;
}
:host(:fullscreen) { width:100vw !important; height:100vh !important }
* { box-sizing:border-box; -webkit-app-region:no-drag }
[hidden] { display:none !important }
.stage {
  --u:min(1vw,1.58vh); --v:min(1vh,0.68vw); --blue:#087afd; --ice:#cbeaff;
  position:absolute; inset:0; overflow:hidden; isolation:isolate; background:#010104;
  font:500 14px/1.2 -apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI Variable Display","Segoe UI",Inter,Arial,sans-serif;
  color:#fff; text-rendering:optimizeLegibility; user-select:none; -webkit-font-smoothing:antialiased;
}
button, input, select { font:inherit; color:inherit; accent-color:var(--blue) }
button, select { cursor:pointer; border:0; background:none; padding:0 }
button:focus-visible, input:focus-visible, select:focus-visible { outline:2px solid #9fe0ff; outline-offset:3px }
button { position:relative; display:inline-flex; justify-content:center; align-items:center; transition:background .16s,transform .18s,opacity .25s }
button:hover { background-color:#ffffff34; transform:scale(1.06); opacity:1 }
button:active { transform:scale(.91) }
button[aria-pressed=true] { background:#ffffffda; color:#101422 }
svg { flex:none; display:block }
button svg { width:52%; height:52%; pointer-events:none }
input[type=range] { cursor:pointer; min-width:0 }
.shell { position:absolute; inset:0; display:grid; place-items:center }
.wall { position:absolute; inset:0; overflow:hidden; background:radial-gradient(ellipse at 32% 16%,#6787b5,transparent 64%),linear-gradient(155deg,#092964,#945766 70%,#1c152c); }
.art, .back { position:absolute; width:100%; height:100%; inset:0; pointer-events:none }
.art { object-fit:contain; mask-image:linear-gradient(to right,transparent var(--l),#000 var(--l2),#000 var(--r2),transparent var(--r)); transform:translate3d(var(--art-x,0%),var(--art-y,0%),0) scale(var(--art-scale,1)) }
.back { object-fit:cover; filter:blur(5.4vmin) saturate(1.22); transform:translate3d(var(--art-x,0%),var(--art-y,0%),0) scale(var(--back-scale,1.21)) }
.live .wall::after { content:""; position:absolute; inset:0; pointer-events:none; background:radial-gradient(ellipse at 55% 43%,transparent 14%,#080d1f36 68%,#0505129e 100%),radial-gradient(ellipse at 28% 21%,#d7e4ff24,transparent 46%); }
.shade { position:absolute; inset:0; background:linear-gradient(#0004,transparent 31%,transparent 64%,#0002),rgba(5,8,19,var(--shade,.23)) }
.stage:not(.live) .shade { background:linear-gradient(180deg,#05071105 24%,#05071008 51%,#02030ca6 100%) }
.stage.mini .wall { inset:23% auto auto 50%; width:calc(28 * var(--v)); height:calc(28 * var(--v)); transform:translateX(-50%); border-radius:14%; box-shadow:0 0 5px #ffffff66,0 0 65px #adceff4a }
.stage.mini .shade,.stage.mini .back { opacity:0 }
.stage.mini .art { mask-image:none; object-fit:cover }
.stage.wide .wall { inset:8.2% 8%; border-radius:calc(1.35 * var(--v)); box-shadow:0 12px 60px #000a }
.traffic { position:absolute; top:1.6%; left:1.2%; display:flex; gap:.4vmin; opacity:.84 }
.traffic button { width:clamp(9px,1.45vmin,18px); aspect-ratio:1; border-radius:50%; background:#ff605c }
.traffic button:nth-child(2) { background:#ffbd44 }
.traffic button:nth-child(3) { background:#47cb54 }
.stage:not(.wide) .traffic, .live .deck, .live .dock, .live .jump, .stage:not(.live) .scene { display:none }
.deck { display:grid; justify-items:center; position:absolute; top:53%; left:10%; right:10%; text-shadow:0 1px 9px #000b }
.wide .deck { top:auto; bottom:15% }
.title { max-width:90%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-weight:650; font-size:clamp(15px,2.35vmin,36px); letter-spacing:-.038em }
.artist { opacity:.77; margin-top:.25em; max-width:90%; text-align:center; font-size:clamp(12px,1.65vmin,26px) }
.transport,.dock { display:flex; align-items:center; gap:.95vmin; justify-content:center }
.transport { margin-top:1.4vmin }
.round,.jump,.dock button { border-radius:100px; background:#e5eeff1c; box-shadow:inset 0 0 0 1px #fff1,0 2px 14px #0001; backdrop-filter:blur(19px) saturate(1.25) }
.round,.dock button { width:clamp(27px,4.8vmin,72px); aspect-ratio:1 }
.transport .play { width:clamp(39px,6.65vmin,98px); background:#e0eaff38 }
.jump,.dock button[data-do=settings] { gap:.48em; width:auto; aspect-ratio:auto; padding:0 1.05em; font-size:clamp(11px,1.5vmin,21px); height:clamp(29px,4vmin,63px) }
.jump { margin-top:1.1vmin }
.jump svg { width:1em; height:1em }
.dock { position:absolute; bottom:13% }
.wide .dock { bottom:9.2% }
.dock button { width:clamp(26px,4.1vmin,60px) }
.edge { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:3; mix-blend-mode:screen; opacity:var(--glow,.8); transition:opacity .5s }
.live .edge { opacity:var(--glow,.8) }
.clock { position:absolute; top:8.8%; left:0; width:100%; text-align:center; text-shadow:0 .06em .3em #0003; opacity:.9; color:#ffffffde }
.day { font-size:calc(2.64 * var(--v)); letter-spacing:-.035em; font-weight:550 }
.time { font-size:calc(14.1 * var(--v)); font-weight:730; line-height:.93; letter-spacing:-.075em; padding-right:.07em; font-variant-numeric:tabular-nums }
.conversation { position:absolute; left:50%; top:48%; transform:translate(-50%,-50%); width:min(64vw,103vh);
  display:flex; flex-direction:column; gap:calc(2.3 * var(--v)); font-size:clamp(17px,min(2.87vw,4.59vh),100px);
  line-height:1.12; letter-spacing:-.03em; font-weight:480;
}
.bubble { position:relative; max-width:65.8%; padding:.53em .8em; border-radius:1.19em;
  overflow-wrap:anywhere; background:var(--fill); color:white; text-align:start;
  box-shadow:0 .12em .54em #080d231c; transform-origin:90% 88%; flex-shrink:0;
}
.bubble.in { align-self:flex-start; --fill:rgba(28,29,36,.965); transform-origin:10% 88% }
.bubble.out { align-self:flex-end; --fill:var(--blue); background:linear-gradient(162deg,#ffffff09,#004cff55),var(--blue) }
.tail { position:absolute; width:.91em; height:.86em; bottom:-.255em; right:.26em; color:var(--blue); fill:currentColor }
.out .tail { color:color-mix(in srgb,var(--blue) 68%,#004cff) }
.in .tail { right:auto; left:.26em; transform:scaleX(-1); color:#24252c }
.phrase { position:relative; z-index:1; white-space:pre-wrap; overflow-wrap:anywhere; unicode-bidi:plaintext }
.letter { position:relative; top:.24em; opacity:0; transition:top 235ms cubic-bezier(.16,1,.28,1),opacity 160ms ease-out }
.letter.read { top:0; opacity:1 }
.letter.snap { transition:none }
.map { width:76%; max-width:76%; border-radius:1.03em; overflow:hidden; align-self:flex-end;
  background:#20232bf7; box-shadow:0 .1em .38em #09091824; position:relative; transform-origin:80% 65% }
.tile { position:relative; height:3.25em; overflow:hidden; background:#0d457e; transform-origin:bottom }
.tile>svg { height:100%; width:100% }
.pin { position:absolute; left:50%; top:42%; width:1.21em; height:1.21em; border-radius:50%;
  background:#127afa; border:.135em solid white; transform:translate(-50%,-50%); box-shadow:0 0 .42em #002b58ad }
.pin:before,.pin:after { content:""; position:absolute; border-radius:50%; inset:-.1em; border:.055em solid #e0f3ffb3; animation:sonar 2.4s ease-out infinite }
.pin:after { animation-delay:-1.2s }
@keyframes sonar { from { transform:scale(.85); opacity:.95 } to { transform:scale(4.6); opacity:0 } }
.mapname { position:absolute; bottom:.6em; left:1em; font-size:.49em; letter-spacing:0; font-weight:650; text-shadow:0 1px .36em #071930; display:flex; align-items:center; gap:.26em }
.mapname svg { width:1.06em; height:1.06em }
.mapbody { padding:.5em .69em .58em; font-weight:640 }
.map .phrase { min-height:2.24em }
.place { display:flex; align-items:center; gap:.39em; color:#cbcdd5; margin-top:.3em; font-size:.7em; letter-spacing:-.015em; font-weight:450 }
.place svg { width:.99em; height:.99em; fill:currentColor }
.map.prior .tile { height:1.72em }
.map.prior .phrase { min-height:0 }
.map.prior .mapname,.map.prior .pin { display:none }
.conversation .prior { opacity:.84 }
.thread-item { flex-shrink:0 }
.shrunk { opacity:0 }
@keyframes ring { 0% { transform:scale(.97); opacity:.55 } to { transform:scale(1.15,1.34); opacity:0 } }
.ping:after { content:""; position:absolute; inset:0; border-radius:inherit; border:.06em solid var(--fill,white); animation:ring .5s ease-out both }
.rail { position:absolute; left:4.05%; top:50%; transform:translateY(-50%); display:flex; align-items:center; gap:.74vmin; opacity:.55; transition:opacity .25s }
.rail:hover,.rail:focus-within { opacity:1 }
.stack { display:flex; flex-direction:column; gap:.85vmin; align-items:center }
.stack .round { background:#141a303b; box-shadow:none; width:clamp(24px,4.52vmin,61px) }
.stack .round:hover { background:#161c3361 }
.stack .play { width:clamp(29px,5.75vmin,78px) }
.volume { position:relative; width:clamp(22px,4.4vmin,63px); height:clamp(78px,15vmin,200px); background:#1e263b5c; overflow:hidden; border-radius:50px; box-shadow:inset 0 0 0 1px #ffffff25 }
.volume input { position:absolute; inset:0; margin:0; width:100%; height:100%; opacity:0; writing-mode:vertical-lr; direction:rtl; touch-action:none }
.volume span { position:absolute; bottom:0; left:0; right:0; height:55%; background:#fafaffdf }
.volume svg { position:absolute; width:55%; height:auto; bottom:11%; left:22.5%; color:#12182e; pointer-events:none }
.volume:focus-within { outline:2px solid #fff }
.tools,.seek,.rail { z-index:5 }
.tools { position:absolute; top:max(12px,3.6vh); right:2.6vw; display:flex; gap:8px }
.tools button { width:clamp(32px,4.8vmin,60px); background:#11172970 }
.seek { position:absolute; display:flex; align-items:center; bottom:3.7%; left:50%; transform:translateX(-50%); width:min(56vw,720px); gap:12px; padding:8px 16px; border-radius:40px; background:#070b1947; backdrop-filter:blur(20px); font-size:12px; font-variant-numeric:tabular-nums }
.seek input { flex:1; height:4px; accent-color:white }
.tools,.seek { transition:opacity .32s }
.sleep .tools:not(:focus-within),.sleep .seek:not(:focus-within) { opacity:0; pointer-events:none }
.sleep { cursor:none }
.tools:focus-within,.rail:hover { cursor:auto }
.fallback { position:absolute; left:50%; top:48%; transform:translate(-50%,-50%); display:flex; flex-direction:column; align-items:center; text-align:center; width:max-content; max-width:70%; padding:22px 30px; border-radius:25px; backdrop-filter:blur(26px); background:#12141fc4; box-shadow:0 15px 65px #02071227 }
.fallback small { color:#d8dcec; font-size:14px; margin-top:14px }
.fallback button { background:#ffffff1f; padding:8px 14px; border-radius:99px; margin-top:14px }
.panel { position:absolute; top:max(64px,10vh); right:2.6vw; width:min(318px,92vw); max-height:85vh; overflow:auto; z-index:8; color:#fff;
  background:linear-gradient(130deg,#302f409e,#101324b8),#090c1444; backdrop-filter:blur(28px) saturate(1.45);
  box-shadow:inset 0 0 0 1px #ffffff29,0 15px 48px #0004; border-radius:21px; padding:14px 16px; font-size:14px; scrollbar-width:thin }
.panel header,.panel label,.panel footer { display:flex; align-items:center; justify-content:space-between; gap:10px; min-height:34px }
.panel header { font-size:19px; font-weight:650; letter-spacing:-.03em; margin-bottom:6px }
.panel fieldset { border:0; padding:8px 0; margin:0; border-top:1px solid #fff2 }
.panel select,.panel button { background:#ffffff19; border-radius:10px; padding:7px 10px; font-size:13px }
.panel select option { color:white; background:#1c2032 }
.panel button:hover { background:#ffffff2b }
.panel input[type=range] { width:41% }
.panel input[type=checkbox] { appearance:none; margin:0; width:34px; height:20px; border-radius:12px; background:#ffffff38; padding:2px; cursor:pointer }
.panel input[type=checkbox]:after { display:block; content:""; width:16px; height:16px; border-radius:50%; background:white; transition:transform .18s }
.panel input:checked { background:var(--blue) }
.panel input:checked:after { transform:translateX(14px) }
.panel small { display:block; font-size:12px; line-height:1.4; color:#dde1f0 }
.panel .source { padding:8px 0 3px; color:#c8deff }
.panel footer { flex-wrap:wrap; justify-content:flex-start; gap:6px }
.panel [data-do=close],.panel [data-do=dismiss] { margin-left:auto }
.pause .pin:before,.pause .pin:after { animation-play-state:paused }
.still *, .still *:before,.still *:after { transition:none!important; animation:none!important }
@media(max-aspect-ratio: 5/4) {
  .conversation { width:78vw; font-size:clamp(16px,3.7vw,48px) }
  .rail { left:1.45vw; gap:3px }
  .volume { width:25px }
  .clock { top:12% }
  .stage.mini .wall { top:auto; bottom:50%; width:min(45vw,28vh); height:min(45vw,28vh) }
  .time { font-size:min(14vw,12vh) }
  .day { font-size:min(3.7vw,2.6vh) }
}
@media(max-aspect-ratio: 9/10), (max-width:600px) {
  .conversation { width:88vw; font-size:clamp(16px,5vw,36px); gap:2vh }
  .bubble { max-width:83% }
  .map { width:85%; max-width:85% }
  .rail { left:50%; top:auto; bottom:13%; transform:translateX(-50%); gap:9px }
  .rail .stack { flex-direction:row; gap:7px }
  .rail .round { width:34px }
  .rail .play { width:41px }
  .rail .volume { display:none }
  .seek { width:88vw }
  .art { mask-image:none }
  .stage.wide .wall { inset:7% }
  .wide .deck { bottom:17% }
}
`;

  const glyph = {
    chat: "M3 6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H9l-5 3v-4a3 3 0 0 1-1-2z M8 10v2m4-5v8m4-6v4",
    back: "M20 5v14l-9-7z M11 5v14l-9-7z",
    next: "M4 5v14l9-7z M13 5v14l9-7z",
    play: "M6 4l14 8-14 8z",
    pause: "M6 5h4v14H6z M14 5h4v14h-4z",
    replay: "M4 5v5h5 M4 10a8.2 8.2 0 1 1 1 7 M12 8v5l3 1",
    forward: "M20 5v5h-5 M20 10a8.2 8.2 0 1 0-1 7 M12 8v5l-3 1",
    lyrics: "M3 5h18M3 10h11M3 15h7M3 20h8M17 14l4 3-4 3z",
    settings: "M3 7h4m5 0h9M3 17h9m5 0h4 M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M17 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0",
    close: "M6 6l12 12M6 18 18 6",
    screen: "M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5",
    album: "M4 4h16v16H4z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    glow: "M12 2Q11 11 2 12Q11 13 12 22Q13 13 22 12Q13 11 12 2Z",
    clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 3",
    volume: "M3 9h4l5-5v16l-5-5H3zM16 9q3 3 0 6m3-9q6 6 0 12",
    mute: "M3 9h4l5-5v16l-5-5H3zM16 10l5 5m0-5-5 5",
    map: "M2 6l7-3 6 3 7-3v15l-7 3-6-3-7 3z M9 3v15m6-12v15",
    move: "M2 10 22 2 14 22l-2-10z"
  };
  const icon = k => `<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" stroke="currentColor"
    fill="${["back","next","play","pause","move"].includes(k) ? "currentColor" : "none"}"
    stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round"><path d="${glyph[k]}"/></svg>`;
  const btn = (act, title, k = act) => `<button type="button" class="round ${act === "play" || act === "mute" ? act : "control"}" data-do="${act}"
    title="${title}" aria-label="${title}">${icon(k)}</button>`;
  const transport = () => btn("back","Previous track") + btn("play","Play or pause") + btn("next","Next track");
  const check = (key, label) => `<label>${label}<input type="checkbox" data-opt="${key}"></label>`;

  // Original schematic artwork. This is a visual cue, not a location request.
  const tile = `<div class="tile">
    <svg viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="park" x2=".2" y2="1"><stop stop-color="#235585"/><stop offset="1" stop-color="#12706d"/></linearGradient>
        <pattern id="blocks" width="22" height="33" patternUnits="userSpaceOnUse" patternTransform="rotate(-24)">
          <path d="M0 0H22 M0 11H22 M0 22H22 M0 0V33" stroke="#99e2df" stroke-width=".85" opacity=".5"/>
        </pattern>
        <linearGradient id="depth" x2="0" y2="1"><stop stop-color="#052056" stop-opacity=".42"/><stop offset=".63" stop-color="#073596" stop-opacity="0"/><stop offset="1" stop-color="#071331" stop-opacity=".58"/></linearGradient>
      </defs>
      <rect width="600" height="120" fill="#0e359d"/>
      <path d="M0 0h36l21 57-12 22 32 41H0z M108 0H417Q392 26 407 54T376 101L367 120H83L64 74l36-27z M485 0H600V80l-39-12-14-27-30 9z" fill="url(#park)"/>
      <path d="M120 -30L177 133M205 -27L285 122M191 119L363 53M7 57L95 36M87 96Q140 86 163 102T240 101T331 91T382 116M370 -22Q400 39 380 70L336 128" fill="none" stroke="#79bcce" stroke-width="2.6" opacity=".7"/>
      <path d="M0 0h36l21 57-12 22 32 41H0z M108 0H417Q392 26 407 54T376 101L367 120H83L64 74l36-27z M485 0H600V80l-39-12-14-27-30 9z" fill="url(#blocks)"/>
      <path d="M220-10L268 99l66-29L296-15Z" fill="#178366" stroke="#66c1ad" stroke-width="2"/>
      <path d="M246 13q12 5 15 22t19 3l-3-19-18 4z M278 71l16-16 17 4-17 11z" fill="#113da2"/>
      <path d="M474 65h34m-28 6h22m-26 6h31m-26 6h20" stroke="#78a5ed" opacity=".6"/>
      <rect width="600" height="120" fill="url(#depth)"/>
    </svg><div class="pin"></div><div class="mapname">${icon("map")} Maps</div></div>`;
  const ui = `<style>${css}</style>
    <div class="stage" role="dialog" aria-modal="true" aria-label="SpicyGlow" tabindex="-1">
      <div class="shell">
        <div class="wall">
          <img class="back" alt="" draggable="false"><img class="art" alt="" draggable="false"><div class="shade"></div>
          <div class="traffic"><button data-do="close" title="Close" aria-label="Close"></button>
            <button data-do="mini" title="Small cover" aria-label="Small cover"></button>
            <button data-do="lyrics" title="Show lyrics" aria-label="Show lyrics"></button></div>
        </div>
        <div class="deck"><div class="title" dir="auto"></div><div class="artist" dir="auto"></div>
          <div class="transport">${btn("replay","Back 10 seconds")}${transport()}${btn("forward","Forward 10 seconds")}</div>
          <button class="jump" data-do="lyrics">${icon("lyrics")} Lyrics</button>
        </div>
        <div class="dock">${btn("album","Expand or shrink cover")}${btn("glow","Toggle edge glow")}${btn("clock","Toggle clock")}
          <button data-do="settings">Settings</button>${btn("chat","Conversation")}${btn("map","Maps")}${btn("screen","Fullscreen")}</div>
      </div>
      <div class="scene">
        <div class="clock"><div class="day"></div><div class="time"></div></div>
        <div class="conversation" aria-live="off"></div>
        <div class="fallback" hidden><div class="title" dir="auto"></div><div class="artist" dir="auto"></div>
          <small role="status"></small><button data-do="settings">Lyrics settings</button></div>
        <div class="rail">
          <div class="stack">${btn("settings","Settings")}${transport()}${btn("album","Album view")}</div>
          <div class="stack"><div class="volume"><span></span>${icon("volume")}<input type="range" min="0" max="100" aria-label="Volume"></div>
            ${btn("mute","Mute or unmute","volume")}</div>
        </div>
        <div class="seek"><span class="elapsed"></span><input type="range" min="0" max="1000" aria-label="Position"><span class="duration"></span></div>
      </div>
      <canvas class="edge" aria-hidden="true"></canvas>
      <div class="tools">${btn("settings","Settings")}${btn("screen","Fullscreen (F)")}${btn("close","Close (Esc)")}</div>
      <aside class="panel" aria-label="Settings" hidden>
        <header>SpicyGlow ${btn("dismiss","Close settings","close")}</header>
        <fieldset>
          <label>Lyrics<select data-opt="mode"><option value="mixed">Conversation + Maps</option><option value="chat">Messages</option><option value="map">Maps</option></select></label>
          <label>Edge colour<select data-opt="accent"><option value="ice">Ice violet</option><option value="art">Album colour</option></select></label>
          <label>Glow<input type="range" min="0" max="100" data-opt="glow"></label>
          <label>Dim cover<input type="range" min="0" max="85" data-opt="shade"></label>
          <label>Sync <output></output><input type="range" min="-2500" max="2500" step="50" data-opt="offset"></label>
          ${check("clock","Time and date")}${check("rail","Side controls")}${check("timeline","Show timeline")}
          ${check("intro","Cover intro")}${check("reduce","Reduce motion")}
        </fieldset>
        <fieldset>${check("lrclib","Try LRCLIB if missing")}
          <small>When enabled, sends title, artist, album and duration to lrclib.net for online tracks.</small>
          <small class="source" role="status"></small>
          <footer><button data-do="import">Open LRC</button><button data-do="reload">Reload lyrics</button><button data-do="reset">Reset</button></footer>
          <input class="file" type="file" accept=".lrc,.elrc,.txt" hidden>
        </fieldset>
        <footer><button data-do="album">Album</button><button data-do="lyrics">Lyrics</button><button data-do="close">Exit</button></footer>
      </aside>
    </div>`;


  function mount(S) {
    const P = S.Player;
    const host = document.createElement("div");
    host.id = "spicy-glow";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = ui; // Only static extension markup. All track data uses textContent.
    const $ = s => root.querySelector(s), all = s => [...root.querySelectorAll(s)];
    const stage = $(".stage"), panel = $(".panel"), wall = $(".wall");
    const thread = $(".conversation"), edge = $(".edge"), ctx = edge.getContext("2d");
    const previouslyFocused = document.activeElement;
    document.body.appendChild(host);
    stage.focus({ preventScroll: true });
    const life = new AbortController();
    const listen = (el, name, fn, capture = false) => el.addEventListener(name, fn, { capture, signal: life.signal });
    const get = (name, fallback = 0) => {
      try { return P[name]?.() ?? fallback; } catch { return fallback; }
    };
    const msNow = () => Math.max(0, Number(get("getProgress")) || 0);
    const total = () => Number(get("getDuration")) || Number(P.data?.item?.metadata?.duration) || 0;
    const format = ms => Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");
    const playing = () => !!get("isPlaying", false);
    let active = true, mode = "", track = "", serial = 0, lookup, lines = [], beats = [], albumHue = "#9273ff";
    let cursor = -2, seen = 0, wordNodes = [], lastMs = -1, lastFrame = 0, lastPoll = -Infinity;
    let lastClock = "", lastPlaying, lastMute, path, frame, playhead = 0, delay1, delay2, idle;
    let source = "", pendingFileTrack = "", dragging = false, lastPaint = -Infinity, lastPaintPos = NaN, phase = 0;
    let tintRGB = [128,91,255];
    let artSerial = 0, artUrl = "", originalSource = "", lastCoverPos = NaN, lastCoverFrame = -Infinity;
    const animations = new Set();
    function animate(node, frames, duration, easing = "cubic-bezier(.2,.8,.21,1)", delay = 0) {
      if (!motion() || !node?.animate) return;
      const anim = node.animate(frames, { duration, easing, delay, fill: "backwards" });
      animations.add(anim);
      anim.onfinish = anim.oncancel = () => animations.delete(anim);
      return anim;
    }
    function wake() {
      stage.classList.remove("sleep");
      clearTimeout(idle);
      if (panel.hidden) idle = setTimeout(() => stage.classList.add("sleep"), 1750);
    }
    function resize() {
      const w = stage.clientWidth, h = stage.clientHeight;
      if (!w || !h) return;
      const width = wall.clientWidth || w, height = wall.clientHeight || h;
      const left = Math.max(0, (width - height) * 50 / width), fade = Math.min(left, 7);
      for (const [k, v] of Object.entries({ l: left, l2: left + fade, r2: 100 - left - fade, r: 100 - left }))
        wall.style.setProperty("--" + k, v + "%");
      const scale = Math.min(devicePixelRatio || 1, 1512 / w, 1000 / h);
      edge.width = Math.round(w * scale);
      edge.height = Math.round(h * scale);
      const W = edge.width, H = edge.height, r = Math.min(W,H) * .014;
      path = new Path2D();
      path.moveTo(r, 1);
      path.lineTo(W - r, 1); path.quadraticCurveTo(W - 1, 1, W - 1, r);
      path.lineTo(W - 1, H - r); path.quadraticCurveTo(W - 1, H - 1, W - r, H - 1);
      path.lineTo(r, H - 1); path.quadraticCurveTo(1, H - 1, 1, H - r);
      path.lineTo(1, r); path.quadraticCurveTo(1, 1, r, 1);
      path.closePath();
      lastPaint = -Infinity;
      fit();
    }

    // Wide feathered bloom, capped backing store, no independent clock.
    function paint(pos,now,running) {
      if (!path || !ctx || !opts.glow) return;
      if (lastPaint > -Infinity && (now-lastPaint < 15 || !motion() || (!running && pos === lastPaintPos))) return;
      const dt = Math.min(100,Math.max(16,now-lastPaint));
      lastPaint = now; lastPaintPos = pos;
      const W=edge.width,H=edge.height,size=Math.min(W,H);
      const n=indexAt(beats,pos),beat=beats[n],real=beat && pos<beat.at+beat.length+100;
      const f=real ? clamp((pos-beat.at)/beat.length,0,1) : 0;
      phase=motion() ? (real?n+phaseTravel(f):pos/670)*.82 : 0;
      const target=(opts.accent==='art'?albumHue:'#805bff').slice(1).match(/../g).map(x=>parseInt(x,16));
      tintRGB=tintRGB.map((c,i)=>c+(target[i]-c)*(motion()&&running?1-Math.exp(-dt/155):1));
      const tint=a=>'rgba('+tintRGB.map(Math.round).join(',')+','+a+')';
      const grad=typeof ctx.createConicGradient==='function'?ctx.createConicGradient(phase-2.12,W*.5,H*.5):null;
      if(grad)for(const [stop,color] of [[0,tint(0)],[.11,tint(.09)],[.18,tint(.3)],[.28,tint(.82)],[.39,'#e3eeff'],[.46,'#fcfdff'],[.57,'#c4d7ff'],[.68,tint(.83)],[.79,tint(.36)],[.9,tint(.06)],[1,tint(0)]])grad.addColorStop(stop,color);
      ctx.clearRect(0,0,W,H);
      ctx.strokeStyle=grad||tint(.72);
      const pulse=real&&motion()?1+.16*(1-ease(f)):1;
      for(const [width,alpha] of [[.14,.024],[.111,.039],[.087,.051],[.066,.073],[.048,.105],[.034,.14],[.023,.18],[.015,.24],[.009,.34],[.004,.48]]){
        ctx.globalAlpha=alpha;ctx.lineWidth=Math.max(1.5,size*width*pulse);ctx.stroke(path);
      }
      ctx.globalAlpha=1;
    }

    function fit() {
      thread.style.fontSize = "";
      const priors = [...thread.querySelectorAll(".prior")];
      for (const prior of priors) prior.hidden = false;
      if (!thread.childElementCount || mode !== "live") return;
      const max = stage.clientHeight * (opts.clock ? .395 : .58);
      let size = parseFloat(getComputedStyle(thread).fontSize);
      for (let i = 0; i < 4 && thread.offsetHeight > max; i++) {
        size = Math.max(12, size * max / thread.offsetHeight * .98);
        thread.style.fontSize = size + "px";
      }
      const dropFirst = [...priors.filter(node=>!node.classList.contains("map")), ...priors.filter(node=>node.classList.contains("map"))];
      for (const node of dropFirst) {
        if (thread.offsetHeight <= max * 1.13) break;
        node.hidden = true;
      }
      if (thread.offsetHeight > max * 1.15) {
        thread.style.fontSize = Math.max(10, size * max / thread.offsetHeight) + "px";
      }
    }

    function makeBox(line, type, prior) {
      const box = document.createElement("div");
      box.className = (type === "map" ? "map" : "bubble " + type) + (prior ? " prior" : " current");
      if (type === "map") {
        box.innerHTML = tile + `<div class="mapbody"><div class="phrase" dir="auto"></div>
          <div class="place">${icon("move")} Central Park, New York</div></div>`;
      } else {
        box.innerHTML = `<svg class="tail" viewBox="0 0 32 30" aria-hidden="true">
          <path d="M0 2h25c-2 12-1 21 5 27C15 26 4 20 0 2Z"/></svg><div class="phrase" dir="auto"></div>`;
      }
      const phrase = box.querySelector(".phrase");
      if (prior) phrase.textContent = line.text;
      else {
        phrase.setAttribute("aria-label", line.text);
        const group = document.createElement("span");
        group.setAttribute("aria-hidden","true");
        wordNodes = [];
        const shown = document.createDocumentFragment();
        for (const { word } of line.words) {
          const before = word.match(/^\s*/u)[0], after = word.match(/\s*$/u)[0];
          shown.append(before);
          for (const letter of graphemes(word.trim())) {
            const span = document.createElement("span");
            span.className = "letter";
            span.textContent = letter;
            shown.append(span);
            wordNodes.push(span);
          }
          shown.append(after);
        }
        group.append(shown);
        phrase.append(group);
      }
      return box;
    }

    function changeLine(i, jump) {
      const animateChange = !jump && motion() && playing();
      const positions = new Map();
      if (animateChange) for (const box of thread.children)
        if (!box.hidden) positions.set(box.dataset.lyricIndex,box.getBoundingClientRect());
      const rows = threadRows(lines,i,opts.mode);
      cursor = i;
      seen = 0;
      wordNodes = [];
      const frag = document.createDocumentFragment();
      for (const { line,type,index } of rows) {
        const node = makeBox(line,type,index !== i);
        node.classList.add("thread-item");
        node.dataset.lyricIndex = String(index);
        frag.append(node);
      }
      thread.replaceChildren(frag);
      if (!rows.length) return;
      const box = thread.lastElementChild, { type } = rows.at(-1);
      fit();
      if (!animateChange) return;
      for (const prior of thread.children) {
        const from = positions.get(prior.dataset.lyricIndex);
        if (!from?.height || prior.hidden || prior === box) continue;
        const to = prior.getBoundingClientRect();
        animate(prior,[{ transform:"translate("+(from.left-to.left)+"px,"+(from.bottom-to.bottom)+"px)" },
          { transform:"translateY(-.06em)",offset:.81 },{ transform:"none" }], 410,"cubic-bezier(.16,1,.3,1)");
        if (prior.classList.contains("map") && Number(prior.dataset.lyricIndex) === i-1)
          animate(prior.querySelector(".tile"),[{height:"3.25em"},{height:"1.72em"}],310,"cubic-bezier(.23,.8,.26,1)");
      }
      const map = type === "map", side = type === "in" ? -1 : 1;
      animate(box, [
        { opacity:.02, transform:`translate(${side * .35}em,1.65em) scale(.96,.88)`, filter:"blur(3px)" },
        { opacity:1, transform:"translateY(-.07em) scale(1.015,1.009)", offset:.72, filter:"blur(0px)" },
        { opacity:1, transform:"none", filter:"none" }
      ], map ? 480 : 420, "cubic-bezier(.16,1,.3,1)");
      if (map) {
        animate(box.querySelector(".pin"),[{opacity:0,scale:.25},{opacity:1,scale:1.15},{scale:1}],355,undefined,160);
        animate(box.querySelector(".place"),[{opacity:0,transform:"translateY(.7em)"},{opacity:1,transform:"none"}],265,undefined,280);
      }
    }

    function renderLyrics(pos) {
      if (mode !== "live" || !lines.length) return;
      const time = pos + opts.offset, i = indexAt(lines, time), line = lines[i];
      const jump = cursor === -2 || time < lastMs - 80 || Math.abs(time - lastMs) > 550;
      lastMs = time;
      if (cursor !== i) changeLine(i, jump);
      if (!line || line.rest) return;
      const limit = motion() ? indexAt(line.letters,time) + 1 : line.letters.length;
      const snap = jump || !playing();
      while (seen > limit) {
        const node = wordNodes[--seen];
        node.classList.add("snap");
        node.classList.remove("read");
      }
      while (seen < limit) {
        const node = wordNodes[seen++];
        node.classList.toggle("snap",snap);
        node.classList.add("read");
      }
    }


    function note(message) {
      $(".source").textContent = message;
      $(".fallback small").textContent = message;
    }
    function setRows(rows, provider) {
      lines = timeline(rows, total());
      if (!lines.some(l => !l.rest)) lines = [];
      cursor = -2;
      thread.replaceChildren();
      source = lines.length ? provider : "";
      $(".fallback").hidden = !!lines.length;
      const exact = lines.filter(l => l.timed).length;
      const count = lines.filter(l => !l.rest).length;
      note(!count ? provider : source + " · " + (exact === count ? "Provider word sync · estimated letters" :
        exact ? "Mixed word and line sync · estimated letters" : "Line sync · estimated words and letters"));
      renderLyrics(msNow());
    }
    async function onlineLyrics(id, meta, token, signal) {
      const valid = () => active && token === serial && !signal.aborted;
      if (!id) {
        if (valid()) setRows([], track ? "Open a timed LRC file for this track" : "Play a track in Spotify");
        return;
      }
      let timer, nativeAvailable = false;
      const duration = total();
      try {
        const url = "https://spclient.wg.spotify.com/color-lyrics/v2/track/" + id + "?format=json&vocalRemoval=false&market=from_token";
        const response = await Promise.race([S.CosmosAsync?.get(url), new Promise(resolve => { timer = setTimeout(resolve, 5800); })]);
        if (!valid()) return;
        const rows = spotifyRows(response);
        if (rows.some(row => row.text.trim() && Number.isFinite(row.at))) {
          setRows(rows, "Spotify");
          nativeAvailable = !!lines.length;
          if (lines.some(l => l.timed)) return;
        }
      } catch {} finally { clearTimeout(timer); }
      if (!valid()) return;
      if (opts.lrclib && meta.title && meta.artist_name && duration) {
        if (!nativeAvailable) note("Checking LRCLIB…");
        const params = new URLSearchParams({ track_name:meta.title, artist_name:meta.artist_name,
          album_name:meta.album_title || "", duration:String(Math.round(duration / 1000)) });
        const stop = new AbortController(), abort = () => stop.abort();
        signal.addEventListener("abort", abort, { once:true });
        const timeout = setTimeout(abort, 7200);
        try {
          const r = await fetch("https://lrclib.net/api/get?" + params, {
            signal:stop.signal, credentials:"omit", referrerPolicy:"no-referrer", redirect:"error"
          });
          const result = r.ok ? await r.json() : null;
          if (!valid()) return;
          if (matchesRecording(result,meta,duration/1000) && typeof result.syncedLyrics === "string" && result.syncedLyrics.length < 512000) {
            const rows = parseLRC(result.syncedLyrics);
            const candidate = timeline(rows,duration);
            if (candidate.some(l => !l.rest) && (!nativeAvailable || candidate.some(l => l.timed))) {
              setRows(rows,"LRCLIB");
              return;
            }
          }
        } catch {} finally { clearTimeout(timeout); signal.removeEventListener("abort", abort); }
      }
      if (valid() && !nativeAvailable) setRows([], opts.lrclib ? "No synced lyrics available · Open an LRC file" :
        "No synced lyrics · Open an LRC file or enable LRCLIB");
    }
    function cover(meta) {
      const raw = String(meta.image_xlarge_url || meta.image_large_url || meta.image_url || "");
      if (raw === originalSource && artUrl) return;
      originalSource = raw;
      const image = raw.replace(/^spotify:image:([a-f\d]+)$/i, "https://i.scdn.co/image/$1");
      artUrl = /^(https:\/\/([a-z0-9-]+\.)*(scdn\.co|spotifycdn\.com|spotifycdn\.net|spotify\.com)\/|spotify:|data:image\/|blob:)/i.test(image) ? image : "";
      const version = ++artSerial;
      const imgs = [$(".back"),$(".art")];
      imgs.forEach(img => { img.hidden = true; img.removeAttribute("src"); });
      if (!artUrl) return;
      const probe = new Image();
      probe.onload = () => {
        if (!active || version !== artSerial) return;
        imgs.forEach(img => {
          img.src = artUrl;
          img.hidden = false;
          if (mode === "live") animate(img, [{ opacity:0 },{ opacity:1 }],450);
        });
      };
      probe.onerror = () => { if (version === artSerial) artUrl = ""; };
      probe.src = artUrl;
    }
    async function getBeats(uri) {
      try {
        const result = await S.getAudioData?.(uri);
        if (!active || track !== uri || !Array.isArray(result?.beats)) return;
        beats = result.beats.map(b => ({ at:b.start * 1000, length:b.duration * 1000 }))
          .filter(b => Number.isFinite(b.at) && b.length > 0);
      } catch {} // Spotify may not expose an analysis for this track.
    }
    async function color(uri) {
      try {
        const colors = await S.colorExtractor?.(uri);
        if (!active || track !== uri) return;
        const hex = String(colors?.VIBRANT || colors?.PROMINENT || "").replace(/^#/, "");
        if (/^[0-9a-f]{6}$/i.test(hex)) albumHue = "#" + hex;
        lastPaint = -Infinity;
      } catch {}
    }
    function syncTrack(force = false) {
      if (!active) return;
      const item = P.data?.item, uri = item?.uri || "", meta = item?.metadata || {};
      if (!force && uri === track) {
        const available = meta.image_xlarge_url || meta.image_large_url || meta.image_url;
        if (available && available !== originalSource) cover(meta);
        return;
      }
      const different = uri !== track;
      track = uri;
      lookup?.abort();
      lookup = new AbortController();
      const token = ++serial;
      const id = uri.match(/^spotify:track:([A-Za-z0-9]{22})$/)?.[1];
      if (different) {
        beats = []; albumHue = "#9273ff"; lastPaint = -Infinity;
        if (id) { getBeats(uri); if (opts.accent === "art") color(uri); }
      }
      for (const a of all(".title")) a.textContent = meta.title || item?.name || "SpicyGlow";
      for (const a of all(".artist")) a.textContent = meta.artist_name || meta.album_artist_name || "";
      cover(meta);
      setRows([], "Finding synced lyrics…");
      onlineLyrics(id, meta, token, lookup.signal);
    }

    async function importLyrics() {
      const el = $(".file"), file = el.files[0], uri = pendingFileTrack;
      el.value = "";
      if (!file || uri !== track) return;
      if (file.size > 512000) { note("Choose an LRC smaller than 500 KB"); return; }
      try {
        const rows = parseLRC(await file.text());
        if (!active || track !== uri) return;
        if (!timeline(rows,total()).some(l => !l.rest)) { note("No timestamped lyrics in this file"); return; }
        ++serial;
        lookup?.abort();
        setRows(rows,"Local LRC");
        view("live");
        settings(false);
      } catch { note("Could not read this file"); }
    }
    function status() {
      const now = new Date();
      const minute = now.toDateString() + now.getHours() + ":" + now.getMinutes();
      if (minute !== lastClock) {
        lastClock = minute;
        $(".day").textContent = now.toLocaleDateString("en-US", { weekday:"short", month:"short", day:"numeric" }).replaceAll(",","");
        $(".time").textContent = (now.getHours() % 12 || 12) + ":" + String(now.getMinutes()).padStart(2,"0");
      }
      const run = playing(), mute = get("getMute",false);
      if (run !== lastPlaying) {
        lastPlaying = run;
        stage.classList.toggle("pause", !run);
        for (const b of all(".play")) b.innerHTML = icon(run ? "pause" : "play");
        lastPaint = -Infinity;
      }
      if (mute !== lastMute) {
        lastMute = mute;
        $(".mute").innerHTML = icon(mute ? "mute" : "volume");
      }
      const v = Math.round(100 * get("getVolume", .6));
      $(".volume span").style.height = (mute ? 0 : v) + "%";
      if (root.activeElement !== $(".volume input")) $(".volume input").value = v;
      if (opts.timeline && !dragging) {
        $(".seek input").value = Math.round(playhead / Math.max(1,total()) * 1000);
        $(".elapsed").textContent = format(playhead);
      }
      if (opts.timeline) $(".duration").textContent = format(total());
    }
    function updateCover(pos,force=false) {
      if (!force && (!motion() || pos === lastCoverPos)) return;
      lastCoverPos = pos;
      const [x,y,art,back] = coverPose(pos,motion());
      wall.style.setProperty("--art-x",x.toFixed(3)+"%");
      wall.style.setProperty("--art-y",y.toFixed(3)+"%");
      wall.style.setProperty("--art-scale",art.toFixed(5));
      wall.style.setProperty("--back-scale",back.toFixed(5));
    }
    function tick(now) {
      if (!active) return;
      if (!document.hidden) {
        if (now - lastPoll >= 200) {
          syncTrack();
          status();
          lastPoll = now;
        }
        if (now - lastFrame >= (lastPlaying && motion() ? 14 : 48)) {
          lastFrame = now;
          playhead = msNow();
          renderLyrics(playhead);
          if (now-lastCoverFrame>=30) { updateCover(playhead); lastCoverFrame=now; }
          paint(playhead, now, lastPlaying);
        }
      }
      frame = requestAnimationFrame(tick);
    }
    function save() {
      try { localStorage.setItem(KEY, JSON.stringify(opts)); } catch {}
    }
    function apply(key) {
      for (const el of all("[data-opt]")) {
        const val = opts[el.dataset.opt];
        if (el.type === "checkbox") el.checked = val;
        else el.value = val;
      }
      $(".clock").hidden = !opts.clock;
      $(".rail").hidden = !opts.rail;
      $(".seek").hidden = !opts.timeline;
      if (!opts.timeline) dragging = false;
      stage.classList.toggle("still", !motion());
      stage.style.setProperty("--shade", clamp(opts.shade,0,85) / 100);
      stage.style.setProperty("--glow", clamp(opts.glow,0,100) / 100);
      $("output").textContent = (opts.offset > 0 ? "+" : "") + opts.offset + " ms";
      for (const n of ["clock","glow"]) $(".dock [data-do=" + n + "]").setAttribute("aria-pressed", String(!!opts[n]));
      if (key === "accent" && opts.accent === "art" && track.startsWith("spotify:track:")) color(track);
      if (!key || key === "clock") resize();
      if (!key || key === "reduce") updateCover(msNow(),true);
      lastPaint = -Infinity;
      if (!key || ["mode","offset","reduce"].includes(key)) {
        cursor = -2;
        renderLyrics(msNow());
      }
      if (!motion()) for (const a of animations) a.cancel();
      if (key === "lrclib" && source !== "Local LRC") syncTrack(true);
    }
    function stopIntro() { clearTimeout(delay1); clearTimeout(delay2); }
    function view(next) {
      if (mode === next) return;
      const from = wall.getBoundingClientRect(), old = mode;
      mode = next;
      stage.classList.remove("mini","wide","live");
      stage.classList.add(next);
      if (old && from.width > 0) {
        const to = wall.getBoundingClientRect();
        const x = from.x + from.width / 2 - to.x - to.width / 2;
        const y = from.y + from.height / 2 - to.y - to.height / 2;
        const base = next === "mini" ? "translateX(-50%)" : "translateX(0px)";
        animate(wall, [
          { transform:`${base} translate(${x}px,${y}px) scale(${from.width/to.width},${from.height/to.height})`, opacity:.8, borderRadius:"5vmin" },
          { transform:base, opacity:1 }
        ], next === "live" ? 380 : 580, "cubic-bezier(.19,.91,.25,1)");
      }
      if (next === "live") {
        cursor = -2;
        renderLyrics(msNow());
        animate($(".scene"), [{ opacity:0 },{ opacity:1 }],255);
      }
      if (next === "wide") animate($(".deck"), [{opacity:0,transform:"translateY(10px)"},{opacity:1,transform:"none"}],350,undefined,130);
      resize();
    }
    function settings(open) {
      panel.hidden = !open;
      if (open) {
        stopIntro();
        animate(panel,[{opacity:0,transform:"translateY(-9px) scale(.98)"},{opacity:1,transform:"none"}],170);
      }
      stage.focus({ preventScroll:true });
      wake();
    }
    function fullscreen() {
      if (document.fullscreenElement === host) document.exitFullscreen?.().catch(() => {});
      else host.requestFullscreen?.().catch(() => S.showNotification?.("Use Spotify’s fullscreen control if fullscreen is unavailable."));
    }
    function seek(ms) {
      if (!total()) return;
      const target = clamp(Math.round(ms), 0, total());
      P.seek(target === 1 ? 0 : target);
      lastMs = -Infinity;
      lastPaint = -Infinity;
      lastPoll = -Infinity;
    }
    const actions = {
      close, screen:fullscreen, dismiss:() => settings(false), settings:() => settings(panel.hidden),
      mini:() => view("mini"), album:() => view(mode === "wide" ? "mini" : "wide"), lyrics:() => view("live"),
      replay:() => seek(msNow() - 10000), forward:() => seek(msNow() + 10000),
      back:() => P.back(), next:() => P.next(), play:() => P.togglePlay(), mute:() => P.toggleMute(),
      glow:() => { opts.glow = opts.glow ? 0 : 76; apply("glow"); save(); },
      clock:() => { opts.clock = !opts.clock; apply("clock"); save(); },
      chat:() => { opts.mode = "mixed"; apply("mode"); save(); view("live"); },
      map:() => { opts.mode = "map"; apply("mode"); save(); view("live"); },
      import:() => { pendingFileTrack = track; $(".file").click(); },
      reload:() => syncTrack(true),
      reset:() => {
        const retry = opts.lrclib && source !== "Local LRC";
        Object.assign(opts,defaults); apply(); save(); if (retry) syncTrack(true);
      }
    };
    listen(stage,"pointermove",wake);
    listen(stage,"pointerdown",wake);
    listen(stage,"click",e => {
      const button = e.target.closest("[data-do]");
      const action = button?.dataset.do;
      if (!panel.hidden && !panel.contains(e.target) && action !== "settings") {
        settings(false); if (!button) return;
      }
      if (!button) {
        if (e.target.closest(".wall")) { stopIntro(); view(mode === "mini" ? "wide" : mode === "wide" ? "live" : mode); }
        return;
      }
      if (!["play","mute","forward","replay","back","next","screen"].includes(action)) stopIntro();
      const result = actions[action]?.();
      if (result?.catch) result.catch(() => S.showNotification?.("This control is unavailable on the current device."));
      if (panel.contains(button) && ["album","lyrics"].includes(action)) settings(false);
      if (e.detail && action !== "import") stage.focus({preventScroll:true});
      lastPoll = -Infinity;
    });
    listen(stage,"input",e => {
      const el = e.target, key = el.dataset.opt;
      if (key && Object.hasOwn(defaults,key)) {
        opts[key] = el.type === "checkbox" ? el.checked : el.type === "range" ? Number(el.value) : el.value;
        apply(key); save();
      } else if (el === $(".volume input")) {
        P.setVolume(+el.value / 100);
        $(".volume span").style.height = el.value + "%";
      } else if (el === $(".seek input")) {
        dragging = true;
        $(".elapsed").textContent = format(total() * el.value / 1000);
      }
    });
    listen($(".seek input"),"change",e => { dragging = false; seek(total() * e.target.value / 1000); });
    listen($(".seek input"),"pointercancel",() => { dragging = false; });
    listen($(".file"),"change",importLyrics);
    listen(window,"keydown",e => {
      if (!active || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") {
        e.preventDefault(); e.stopImmediatePropagation();
        if (!panel.hidden) settings(false); else close();
        return;
      }
      wake();
      if (e.key === "Tab") {
        const available = all("button,input,select").filter(el => el.getClientRects().length && (panel.hidden || panel.contains(el)));
        const index = available.indexOf(root.activeElement), count = available.length;
        e.preventDefault(); e.stopImmediatePropagation();
        if (count) available[index < 0 ? (e.shiftKey ? count - 1 : 0) : (index + (e.shiftKey ? -1 : 1) + count) % count].focus();
        return;
      }
      if (root.activeElement?.matches("button,input,select")) return;
      const fn = ({ " ":actions.play, arrowleft:() => seek(msNow()-5000), arrowright:() => seek(msNow()+5000),
        f:fullscreen, s:actions.settings, l:() => { stopIntro(); view(mode === "live" ? "wide" : "live"); } })[e.key.toLowerCase()];
      if (fn) { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat || e.key.startsWith("Arrow")) fn(); }
    },true);
    listen(window,"resize",resize);
    listen(reduced,"change",() => apply("reduce"));
    const update = () => { if (active) { syncTrack(); lastPoll = -Infinity; } };
    P.addEventListener?.("songchange",update);
    P.addEventListener?.("onplaypause",update);
    function close() {
      if (!active) return;
      active = false; serial++;
      lookup?.abort(); life.abort();
      P.removeEventListener?.("songchange",update);
      P.removeEventListener?.("onplaypause",update);
      stopIntro(); clearTimeout(idle); cancelAnimationFrame(frame);
      for (const anim of animations) anim.cancel();
      if (document.fullscreenElement === host) document.exitFullscreen?.().catch(() => {});
      host.remove();
      previouslyFocused?.focus?.({ preventScroll:true });
      instance = null;
    }

    apply(); syncTrack(true); status();
    if (motion() && opts.intro) {
      view("mini");
      delay1 = setTimeout(() => view("wide"),400);
      delay2 = setTimeout(() => view("live"),3340);
    } else view("live");
    wake(); tick(performance.now());
    return { close };
  }

  let instance = null;
  function start() {
    const S = window.Spicetify;
    if (!S?.Player?.getProgress || !document.body) return setTimeout(start, 400);
    const toggle = () => {
      if (instance) instance.close();
      else instance = mount(S);
    };
    window.addEventListener("keydown", e => {
      if (e.ctrlKey && e.altKey && !e.shiftKey && !e.repeat && e.code === "KeyL") {
        e.preventDefault(); e.stopImmediatePropagation(); toggle();
      }
    }, true);
    let attempts = 0;
    function register() {
      if (!S.Topbar?.Button) {
        if (++attempts < 100) setTimeout(register,500);
        return;
      }
      try {
        new S.Topbar.Button("SpicyGlow (Ctrl+Alt+L)",icon("chat"),toggle,false,true);
      } catch (error) {
        console.warn("SpicyGlow could not add its button. Try Ctrl+Alt+L.", error);
      }
    }
    register();
  }
  start();
})();
