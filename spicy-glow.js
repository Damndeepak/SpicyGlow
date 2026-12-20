// NAME: SpicyGlow
// AUTHOR: SpicyGlow contributors
// DESCRIPTION: A fullscreen conversation in sync with the current track.
// VERSION: 1.4.2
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
  function legacyNeonLaps(mode,pos,duration,independentMs) {
    if (mode === "strong") return Math.max(0, independentMs)/1000*.52;
    if (mode === "ultra") return Math.max(0, independentMs)/1000*.92;
    return Math.max(0,pos)*(duration > 0 ? 12/duration : .00007);
  }
  function coverPose(pos,enabled=true) {
    if (!enabled) return [0,0,1,1.21];
    const t=Math.max(0,pos)/1000;
    const breath=1.026+.014*Math.sin(t*Math.PI/13);
    return [1.25*Math.sin(t*Math.PI/27),.86*Math.sin(t*Math.PI/19),breath,breath*1.21];
  }

  // Layered backdrop motion: focused art and glass reflections on separate planes.
  function kineticPose(age,side=1,hero=false,enabled=true) {
    if (!enabled) return [1,0,0,1,0];
    const fall=clamp(age/330,0,1), pop=clamp(age/540,0,1), settle=1-(1-fall)**3;
    const bounce=Math.sin(Math.PI*pop)*(1-pop);
    const alpha=clamp((age+28)/152,0,1);
    return [alpha,(1-settle)*.15*side,(1-settle)*(hero?.82:.57),
      .91+.09*settle+bounce*(hero?.19:.088), (1-settle)*-6*side];
  }

  function coverLayers(pos,enabled=true) {
    if (!enabled) return [0,0,1,0,0,1.21,0,0,1.18,0];
    const t=Math.max(0,pos)/1000, wave=(period,phase=0)=>Math.sin(t*Math.PI*2/period+phase);
    return [2.55*wave(24),1.35*wave(19,.5),1.055+.018*wave(22),
      -4.1*wave(30,.9),-2.55*wave(24,.8),1.23+.033*wave(26),
      4.8*wave(32,.45),-2.2*wave(21,.2),1.2+.036*wave(28,.6),1.9*wave(35,.35)];
  }
  function lyricWidths(value) {
    const pct=clamp(Number.isFinite(value)?value:110,85,135), delta=(pct-100)/100;
    return {pct, letter:-.03+.18*delta, word:.28*delta, room:delta*19};
  }
  const boxOptions=["bubble","slide","glass","pop"];
  const neonPresets={aurora:["#7b5cff","#36e6cf"], candy:["#ff53bf","#52cdff"], sunset:["#ff4d73","#ffb057"]};
  function colorValue(hex,fallback="#805bff") { return /^#[0-9a-f]{6}$/i.test(hex)?hex.toLowerCase():fallback; }
  function neonColors(opts,album) {
    if(opts.accent==="art")return [colorValue(album)];
    if(opts.accent==="custom")return [colorValue(opts.neonA)];
    if(opts.accent==="mix")return Object.hasOwn(neonPresets,opts.neonPair)?neonPresets[opts.neonPair]:
      [colorValue(opts.neonA),colorValue(opts.neonB,"#31d8ed")];
    return ["#805bff"];
  }
  function neonGradient(a,b=a) {
    a=colorValue(a);b=colorValue(b,a);
    return "conic-gradient(from 0deg,transparent 0deg,"+a+"30 34deg,"+a+"8c 83deg,"+a+
      " 113deg,#f5f3ff 127deg,"+b+" 147deg,"+b+"ba 173deg,"+b+"46 219deg,transparent 290deg)";
  }
  function neonPeriod(speed,duration) {
    if(speed==="strong")return 1000/.52;
    if(speed==="ultra")return 1000/.92;
    return Math.max(400,duration>0?duration/12:1000/.07);
  }
  const renderModes=["auto","full","light"];
  function renderSample(state,ms) {
    // Exclude resume/visibility gaps, and require multiple consistent windows.
    if(!Number.isFinite(ms)||ms<=0||ms>1000) { state.elapsed=0;state.frames=0;state.misses=0;return state.light; }
    state.elapsed+=ms;state.frames++;if(ms>27)state.misses++;
    if(state.elapsed<1150)return state.light;
    const rate=state.frames*1000/state.elapsed, misses=state.misses/state.frames;
    if(!state.light) {
      state.bad=rate<43||misses>.28?state.bad+1:0;
      if(state.bad>=2){state.light=true;state.bad=0;state.good=0;}
    } else {
      state.good=rate>=54&&misses<.075?state.good+1:0;
      if(state.good>=7){state.light=false;state.good=0;state.bad=0;}
    }
    state.elapsed=0;state.frames=0;state.misses=0;
    return state.light;
  }
  function bubbleLead(available, animate=true) {
    return animate ? Math.max(0,Math.min(112,Number.isFinite(available)?Math.floor(available*.10):112)) : 0;
  }
  function entrance(type,available=Infinity,style="bubble") {
    const map=type==="map", side=type==="in"?-1:1;
    const limit=ms=>Math.max(0,Math.min(ms,available*.82));
    if(style==="bubble")return {duration:limit(map?380:355),easing:"linear",frames:[
      {opacity:0,transform:"translate3d("+(side*.24)+"em,"+(map?1.44:1.24)+"em,0) scale(.89,.825)",easing:"cubic-bezier(.18,.74,.25,1)"},
      {opacity:1,transform:"translate3d(0,-.29em,0) scale(1.045,1.071)",offset:.56,easing:"cubic-bezier(.25,.7,.3,1)"},
      {opacity:1,transform:"translate3d(0,.073em,0) scale(.991,.979)",offset:.83,easing:"cubic-bezier(.16,.68,.26,1)"},
      {opacity:1,transform:"translate3d(0,0,0) scale(1)"}
    ]};
    if(style==="slide")return {duration:limit(map?550:490),easing:"cubic-bezier(.19,.77,.25,1)",frames:[
      {opacity:0,transform:"translate3d("+(side*(map?1.1:3.25))+"em,.47em,0) scale(.977)"},
      {opacity:.94,transform:"translate3d("+(side*.1)+"em,.045em,0) scale(.998)",offset:.64},
      {opacity:1,transform:"translate3d(0,0,0) scale(1)"}
    ]};
    if(style==="glass")return {duration:limit(map?665:565),easing:"cubic-bezier(.21,.67,.24,1)",frames:[
      {opacity:.25,clipPath:"inset(46% 5% 44% 5% round .8em)",transform:"translate3d(0,1.14em,0) scale(.974,.94)"},
      {opacity:.78,clipPath:"inset(22% 1.5% 17% 1.5% round .62em)",transform:"translate3d(0,.27em,0) scale(.995,.98)",offset:.37},
      {opacity:1,clipPath:"inset(0% 0% 0% 0% round .4em)",transform:"translate3d(0,0,0) scale(1)"}
    ]};
    if(style==="pop")return {duration:limit(map?515:440),easing:"cubic-bezier(.23,.74,.32,1)",frames:[
      {opacity:0,transform:"translate3d(0,.73em,0) scale(.885)"},
      {opacity:.99,transform:"translate3d(0,-.075em,0) scale(1.033)",offset:.57},
      {opacity:1,transform:"translate3d(0,0,0) scale(1)"}
    ]};
    return { duration:Math.max(110,Math.min(map?620:535,available*.82)), frames:[
      {opacity:0,transform:"translate3d("+side*.32+"em,"+(map?2.4:1.85)+"em,0) scale(.965,.935)"},
      {opacity:.9,transform:"translate3d(0,.12em,0) scale(.995,.99)",offset:.59},
      {opacity:1,transform:"translate3d(0,0,0) scale(1)"}
    ] };
  }

  if (typeof window === "undefined") {
    if (typeof module !== "undefined") module.exports = { indexAt, parseLRC, spotifyRows, estimate, timeline, kind, phaseTravel, letterCues, graphemes, matchesRecording, threadRows, coverPose, legacyNeonLaps, coverLayers, entrance, kineticPose, bubbleLead, lyricWidths, neonColors, neonPeriod, boxOptions, renderSample, neonGradient };
    return;
  }
  if (window !== window.top || window.__spicyGlowV1) return;
  window.__spicyGlowV1 = true;
  const KEY = "spicyGlow.settings.v1";
  const defaults = { mode: "mixed", glow: 76, shade: 23, offset: 0, timeline: true, lyricWidth:110,
    clock: true, intro: true, coverMotion: true, rail: true, reduce: false, lrclib: false, accent: "ice", neon: "normal", neonA:"#805bff", neonB:"#31d8ed", neonPair:"custom", boxStyle:"bubble", renderMode:"auto", artSource: "video", lyricAnimation: window.__spicyglow_fixture ? "kinetic" : "standard" };
  const opts = { ...defaults };
  
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
    if(saved?.lightRender===true&&!renderModes.includes(saved.renderMode))opts.renderMode="light";
    for (const key in defaults) if (typeof saved?.[key] === typeof defaults[key]) opts[key] = saved[key];
  } catch {}
  if(!boxOptions.includes(opts.boxStyle))opts.boxStyle="bubble";
  if(!renderModes.includes(opts.renderMode))opts.renderMode="auto";
  opts.neonA=colorValue(opts.neonA); opts.neonB=colorValue(opts.neonB,"#31d8ed");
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
.art, .back, .cover-video { position:absolute; width:100%; height:100%; inset:0; pointer-events:none }
.cover-video { object-fit:cover; opacity:.93; pointer-events:none; transform:translate3d(var(--art-x,0%),var(--art-y,0%),0) scale(var(--art-scale,1.024)) }
.stage.mini .cover-video { transform:scale(var(--art-scale,1.015)) }
.cover-video.local { object-fit:contain; opacity:1; filter:none;
  mask-image:linear-gradient(to right,transparent var(--l),#000 var(--l2),#000 var(--r2),transparent var(--r));
  transform:translate3d(var(--art-x,0%),var(--art-y,0%),0) rotate(var(--art-rot,0deg)) scale(var(--art-scale,1)) }
.stage.mini .cover-video.local { mask-image:none; object-fit:contain }
.wall.playing-cover .art { visibility:hidden }
.art { object-fit:contain; mask-image:linear-gradient(to right,transparent var(--l),#000 var(--l2),#000 var(--r2),transparent var(--r)); transform:translate3d(var(--art-x,0%),var(--art-y,0%),0) scale(var(--art-scale,1)) rotate(var(--art-rot,0deg)) }
.back { object-fit:cover; filter:blur(2.6vmin) saturate(1.17); transform:scale(1.18) }
.light-render .back { display:none }
.light-render .pin:before,.light-render .pin:after { animation:none; opacity:0 }
.light-render .panel { backdrop-filter:none; background:#17182aed }
.light-render .round,.light-render .seek,.light-render .dock button,.light-render .jump,.light-render .fallback { backdrop-filter:none }
.stage.mini .art { transform:scale(var(--art-scale,1)) }
.live .wall::after { content:""; position:absolute; inset:0; pointer-events:none; background:radial-gradient(ellipse at 55% 43%,transparent 14%,#080d1f36 68%,#0505129e 100%),radial-gradient(ellipse at 28% 21%,#d7e4ff24,transparent 46%); }
.shade { position:absolute; inset:0; background:linear-gradient(#0004,transparent 31%,transparent 64%,#0002),rgba(5,8,19,var(--shade,.23)) }
.stage:not(.live) .shade { background:linear-gradient(180deg,#05071105 24%,#05071008 51%,#02030ca6 100%) }
.stage.mini .wall { inset:23% auto auto 50%; width:calc(28 * var(--v)); height:calc(28 * var(--v)); transform:translateX(-50%); border-radius:14%; box-shadow:0 0 5px #ffffff66,0 0 65px #adceff4a }
.stage.mini .shade,.stage.mini .back,.stage.mini .refraction { opacity:0 }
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
.edge { position:absolute; inset:0; pointer-events:none; overflow:hidden; z-index:3;
  opacity:var(--glow,.8); transition:opacity .18s; isolation:isolate;
  --neon-a:#805bff; --neon-b:#805bff;
}
.edge-side { position:absolute; top:0; bottom:0; width:min(10.7vw,122px); opacity:.84 }
.edge-side.left { left:0; background:linear-gradient(to right,var(--neon-a),transparent); opacity:.67 }
.edge-side.right { right:0; background:linear-gradient(to left,var(--neon-b),transparent); opacity:.67 }
.edge-motion { position:absolute; inset:0; overflow:hidden;
  mask-image:linear-gradient(to right,#000,transparent min(11vw,120px)),
             linear-gradient(to left,#000,transparent min(11vw,120px)),
             linear-gradient(to bottom,#0008,transparent min(4vh,42px)),
             linear-gradient(to top,#0008,transparent min(4vh,42px));
}
@supports not (mask-image:linear-gradient(black,transparent)) { .edge-motion { display:none } }
.edge-square { position:absolute; left:50%; top:50%; width:var(--edge-diameter,145vmax); aspect-ratio:1;
  transform:translate(-50%,-50%); pointer-events:none }
.edge-wheel { display:block; width:100%; height:100%; transform:rotate(.21turn); opacity:.76 }
.neon-swatch { display:inline-block; vertical-align:middle; width:1.1em; height:1.1em; border-radius:50%;
  border:1px solid #ffffff50; margin:0 .2em 0 .15em }
.clock { position:absolute; top:8.8%; left:0; width:100%; text-align:center; text-shadow:0 .06em .3em #0003; opacity:.9; color:#ffffffde }
.day { font-size:calc(2.64 * var(--v)); letter-spacing:-.035em; font-weight:550 }
.time { font-size:calc(14.1 * var(--v)); font-weight:730; line-height:.93; letter-spacing:-.075em; padding-right:.07em; font-variant-numeric:tabular-nums }
.conversation { position:absolute; left:50%; top:48%; transform:translate(-50%,-50%); width:min(calc(64vw + var(--lyric-room,0vw)),calc(103vh + var(--lyric-room,0vw)));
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
.phrase { position:relative; z-index:1; white-space:pre-wrap; overflow-wrap:anywhere; unicode-bidi:plaintext; letter-spacing:var(--lyric-letter,-.012em); word-spacing:var(--lyric-word,.028em) }
.letter-run { display:inline; white-space:nowrap }
.letter-run.long { white-space:normal }
.letter { display:inline-block; transform:translateY(.31em); opacity:0; transition:transform 220ms cubic-bezier(.18,1,.27,1),opacity 140ms ease-out }
.letter.read { transform:none; opacity:1 }
.letter.joined { display:inline; transform:none }
.letter.snap { transition:none }
.kinetic .current .phrase { font-size:1.24em; font-weight:760; line-height:1.12; overflow-wrap:anywhere }
.kinetic .current.map .phrase { font-size:1.33em }
.kinetic-word { display:inline-block; max-width:100%; opacity:0; transform-origin:50% 86% }
.kinetic-word.read { opacity:1 }
.kinetic-word.hero { color:#e8e0ff; font-weight:880; font-size:1.14em; text-shadow:0 .05em .46em #b48bff55 }
.still .kinetic-word { opacity:1; transform:none }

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
  .conversation { width:min(86vw,calc(78vw + var(--lyric-room,0vw))); font-size:clamp(16px,3.7vw,48px) }
  .rail { left:1.45vw; gap:3px }
  .volume { width:25px }
  .clock { top:12% }
  .stage.mini .wall { top:auto; bottom:50%; width:min(45vw,28vh); height:min(45vw,28vh) }
  .time { font-size:min(14vw,12vh) }
  .day { font-size:min(3.7vw,2.6vh) }
}
@media(max-aspect-ratio: 9/10), (max-width:600px) {
  .conversation { width:min(94vw,calc(88vw + var(--lyric-room,0vw))); font-size:clamp(16px,5vw,36px); gap:2vh }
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

  // Original vector map, inspired by Manhattan’s street grid. Approximate, not for navigation.
  const tile = `<div class="tile">
    <svg viewBox="0 0 600 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="600" height="120" fill="#101820"/>
      <g transform="rotate(-9 300 60)">
        <path d="M-50 26Q13 33 50 21T104-12H-50zM508 135q15-22 52-28t90-28v56z" fill="#152d3a"/>
        <path d="M-50 27Q13 34 50 22T104-11M508 135q15-22 52-28t90-28" fill="none" stroke="#315263" stroke-width="1.5"/>
        <path d="M-24 31h647 M-24 119h647 M-24 106h647 M-24 16h647 M-24 3h647" stroke="#263846" stroke-width="1" fill="none"/>
        <path d="${Array.from({length:44},(_,i)=>{const x=11+14*i;return 'M'+x+' -32V153'}).join(' ')}" fill="none" stroke="#263645" stroke-width=".8"/>
        <path d="M-36 20Q66 40 117 63T245 123M-16 38H642M-16 99H642M-16 13H642M-16 117H642M92-40v210M205-40v210M326-40v210M448-40v210M548-40v210" stroke="#405160" stroke-width="1.2" fill="none"/>
        <path d="M91 39H503V98H93q-3 0-3-3V42q0-3 1-3z" fill="#20332e" stroke="#577166" stroke-width="1.15"/>
        <path d="M112 53q42-8 86-1t67 1q15 1 28-1m74 0q65-12 116 0m-359 32q60 3 100-3t79 2q94 6 180 1M114 51q-16 7-11 18t15 16m370-33q10 12 4 22t-12 10" fill="none" stroke="#617568" stroke-width="1" opacity=".65"/>
        <path d="M173 37v62m62-62q-3 22 2 32t-1 30m66-62q7 18 3 41v21m96-62q-8 28 0 62" fill="none" stroke="#748277" stroke-width="1.1" opacity=".72"/>
        <path d="M212 48q9-4 20-1l16 10 9 1q1 9-10 11l-6-5-11 1-9-8-13-6zM318 64q16-14 35-13 19 0 35 8l-6 14q-14 6-25 9-10 1-24-3-13-3-17-10zM458 48q17 0 19 6-4 9-14 8l-10-5zM112 77q13-7 20-1l5 9-7 3-14-3z" stroke="#3b6070" fill="#163140" stroke-width="1"/>
        <path d="M128 49h26v13h-26zM269 55h19v13h-19zM420 59l19-5 9 15-24 6z" fill="#2e4538" stroke="#415c4d" stroke-width=".6"/>
        <g fill="#98aeaa" font-family="system-ui,sans-serif" font-size="8" font-weight="600" letter-spacing="1">
          <text x="128" y="32">UPPER WEST SIDE</text><text x="376" y="113">UPPER EAST SIDE</text>
          <text x="259" y="92" fill="#b3c8af">CENTRAL PARK</text><text x="326" y="72" fill="#9dbcc6" font-size="7" letter-spacing=".65">RESERVOIR</text>
        </g>
      </g>
      <path transform="rotate(52 565 23)" d="M565 31V15m-4 6 4-6 4 6" fill="none" stroke="#b4c4cd" stroke-width="1.1" opacity=".85"/>
      <text x="565" y="42" text-anchor="middle" fill="#b4c4cd" font-size="7" font-family="system-ui,sans-serif">N</text>
    </svg><div class="pin"></div><div class="mapname">${icon("map")} NYC</div></div>`;

  const ui = `<style>${css}</style>
    <div class="stage" role="dialog" aria-modal="true" aria-label="SpicyGlow" tabindex="-1">
      <div class="shell">
        <div class="wall">
          <img class="back" alt="" draggable="false"><img class="art" alt="" draggable="false"><video class="cover-video" muted playsinline loop aria-hidden="true" hidden></video><div class="shade"></div>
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
      <div class="edge" aria-hidden="true" hidden><span class="edge-side left"></span><span class="edge-side right"></span><div class="edge-motion"><div class="edge-square"><div class="edge-wheel"></div></div></div></div>
      <div class="tools">${btn("settings","Settings")}${btn("screen","Fullscreen (F)")}${btn("close","Close (Esc)")}</div>
      <aside class="panel" aria-label="Settings" hidden>
        <header>SpicyGlow ${btn("dismiss","Close settings","close")}</header>
        <fieldset>
          <label>Lyrics<select data-opt="mode"><option value="mixed">Conversation + Maps</option><option value="chat">Messages</option><option value="map">Maps</option></select></label>
          <label>Box motion<select data-opt="boxStyle"><option value="bubble">Quick Bubble</option><option value="slide">Message Slide</option><option value="glass">Glass Unfold</option><option value="pop">Soft Pop</option></select></label>
          <label>Lyrics animation<select data-opt="lyricAnimation"><option value="standard">Original</option><option value="kinetic">Kinetic Typography</option></select></label>
          <label>Cover artwork<select data-opt="artSource"><option value="video">Animated clip when available</option><option value="photo">Original artwork</option></select></label>
          <label>Neon speed<select data-opt="neon"><option value="normal">Normal</option><option value="strong">Strong</option><option value="ultra">Ultra Strong</option></select></label>
          <label>Neon colour<select data-opt="accent"><option value="ice">Ice violet</option><option value="art">Album colour</option><option value="custom">Custom colour</option><option value="mix">Two-colour mix</option></select></label>
          <label class="pair-picker" hidden>Mix preset<select data-opt="neonPair"><option value="custom">Custom pair</option><option value="aurora">Aurora</option><option value="candy">Candy</option><option value="sunset">Sunset</option></select></label>
          <label class="color-a" hidden>Colour A<input type="color" data-opt="neonA"></label>
          <label class="color-b" hidden>Colour B<input type="color" data-opt="neonB"></label>
          <small class="neon-colours"><span class="neon-swatch swatch-a"></span><span class="neon-swatch swatch-b"></span> <span class="neon-pair-value"></span></small>
          <label>Glow<input type="range" min="0" max="100" data-opt="glow"></label>
          <label>Dim cover<input type="range" min="0" max="85" data-opt="shade"></label>
          <label>Lyric width <output class="width-value"></output><input type="range" min="85" max="135" step="1" data-opt="lyricWidth"></label>
          <label>Sync <output class="sync-value"></output><input type="range" min="-2500" max="2500" step="50" data-opt="offset"></label>
          ${check("clock","Time and date")}${check("rail","Side controls")}${check("timeline","Show timeline")}
          <label>Performance<select data-opt="renderMode"><option value="auto">Auto</option><option value="full">Full</option><option value="light">Light</option></select></label>
          <small class="render-mode-note"></small>
          ${check("intro","Cover intro")}${check("coverMotion","Cover depth motion")}${check("reduce","Reduce motion")}
        </fieldset>
        ${window.SpicyCoverMotionPreview ? "" : `<fieldset>
          <small class="cover-status" role="status">No clip saved for this cover</small>
          <footer><button data-do="cover-import" disabled>Add cover clip</button><button data-do="cover-remove" disabled>Remove clip</button></footer>
          <input class="cover-file" type="file" accept="video/mp4,video/webm,.mp4,.webm" hidden>
        </fieldset>`}
        <fieldset>${check("lrclib","Try LRCLIB if missing")}
          <small>When enabled, sends title, artist, album and duration to lrclib.net for online tracks.</small>
          <small class="source" role="status"></small>
          <footer><button data-do="import">Open LRC</button><button data-do="reload">Reload lyrics</button><button data-do="reset">Reset</button></footer>
          <input class="file" type="file" accept=".lrc,.elrc,.txt" hidden>
        </fieldset>
        <footer><button data-do="album">Album</button><button data-do="lyrics">Lyrics</button><button data-do="close">Exit</button></footer>
      </aside>
    </div>`;


  // A user-supplied clip stays in this Spotify profile; never request a remote asset.
  function mountLocalCover(video, onState) {
    let dbPromise, key="", revision=0, operation=0, url="", closed=false, state="";
    let enabled=false, running=false, decoded=false, pending=false, autoplayBlocked=false, lastSeek=-Infinity;
    video.muted=true; video.defaultMuted=true; video.loop=true; video.playsInline=true; video.preload="auto";
    function note(next) { if(next!==state) { state=next; onState(next); } }
    function db() {
      if (!dbPromise) dbPromise=new Promise((resolve,reject)=>{
        if (!globalThis.indexedDB) { reject(Error("Storage unavailable")); return; }
        const req=indexedDB.open("spicyglow-local-covers",1);
        req.onupgradeneeded=()=>req.result.createObjectStore("covers");
        req.onblocked=()=>reject(Error("Storage blocked"));
        req.onerror=()=>reject(req.error);
        req.onsuccess=()=>{if(closed)req.result.close();resolve(req.result);};
      });
      return dbPromise;
    }
    async function transact(mode,cb) {
      const storage=await db();
      if(closed) throw Error("Closed");
      return new Promise((resolve,reject)=>{
        const tx=storage.transaction("covers",mode), req=cb(tx.objectStore("covers"));
        tx.oncomplete=()=>resolve(req.result);
        tx.onabort=tx.onerror=()=>reject(tx.error||req.error);
      });
    }
    function resetMedia() {
      decoded=false; pending=false; autoplayBlocked=false; lastSeek=-Infinity;
      video.hidden=true; video.pause(); video.removeAttribute("src"); video.load();
      if(url) { URL.revokeObjectURL(url); url=""; }
    }
    function hasFrame() {
      if(!url||closed||video.currentSrc!==url||video.readyState<2)return;
      decoded=true; video.hidden=!enabled||autoplayBlocked; if (!autoplayBlocked) note(enabled?"ready":"off");
    }
    function badFrame() { if(url&&!closed&&video.error&&video.currentSrc===url){resetMedia();note("error");} }
    video.addEventListener("loadeddata",hasFrame);
    video.addEventListener("seeked",hasFrame);
    video.addEventListener("error",badFrame);
    async function refresh(next,force=false) {
      if(closed||(!force&&key===next))return;
      key=next;
      const id=++revision;
      resetMedia();
      if(!key){note("none");return;}
      note("loading");
      try {
        const file=await transact("readonly",s=>s.get(next));
        if(closed||id!==revision)return;
        if(!file){note("none");return;}
        url=URL.createObjectURL(file);video.src=url;video.load();
      } catch { if(!closed&&id===revision)note("error"); }
    }
    function playable(blob) {
      return new Promise(resolve=>{
        const asset=URL.createObjectURL(blob);
        const probe=document.createElement("video");
        probe.muted=true; probe.preload="auto";
        const finish=ok=>{
          clearTimeout(timer);probe.onerror=probe.onloadeddata=null;
          probe.removeAttribute("src");probe.load();URL.revokeObjectURL(asset);resolve(ok);
        };
        const timer=setTimeout(()=>finish(false),4500);
        probe.onerror=()=>finish(false);
        probe.onloadeddata=()=>finish(Number.isFinite(probe.duration)&&probe.duration>.05&&probe.videoWidth>0&&probe.videoHeight>0&&probe.videoWidth*probe.videoHeight<=8_300_000);
        probe.src=asset;
      });
    }
    async function importClip(file,which) {
      const id=++operation;
      if(closed||!which||which!==key||!file)return false;
      try {
        if(file.size<12||file.size>30*1024*1024)throw Error("Invalid size");
        const b=new Uint8Array(await file.slice(0,12).arrayBuffer());
        const mp4=b[4]===102&&b[5]===116&&b[6]===121&&b[7]===112;
        const webm=b[0]===26&&b[1]===69&&b[2]===223&&b[3]===163;
        if(!mp4&&!webm)throw Error("Invalid container");
        const blob=file.slice(0,file.size,mp4?"video/mp4":"video/webm");
        if(!await playable(blob))throw Error("Video cannot be decoded");
        if(closed||id!==operation||which!==key)return false;
        await transact("readwrite",s=>s.put(blob,which));
        if(closed||id!==operation||which!==key)return false;
        await refresh(which,true);
        return true;
      } catch { return false; }
    }
    async function remove() {
      const which=key;
      if(closed||!which)return false;
      const id=++operation;
      try {
        await transact("readwrite",s=>s.delete(which));
        if(!closed&&id===operation&&which===key)await refresh(which,true);
        return true;
      } catch { return false; }
    }
    function step(pos,playing,show) {
      if(closed)return;
      enabled=!!show&&!document.hidden;
      running=enabled&&playing;
      if(!url)return;
      if(!enabled){video.pause();video.hidden=true;autoplayBlocked=false;note("off");return;}
      if(decoded&&!autoplayBlocked){video.hidden=false;note("ready");}
      const d=video.duration,now=performance.now();
      if(Number.isFinite(d)&&d>.05&&now-lastSeek>=150&&!video.seeking) {
        const target=Math.max(0,pos||0)/1000%d, drift=Math.abs(target-video.currentTime);
        if(Math.min(drift,Math.abs(d-drift))>(running ? .30 : .045)) {
          try {video.currentTime=target;lastSeek=now;} catch {}
        }
      }
      if(!running){if(!video.paused)video.pause();autoplayBlocked=false;return;}
      if(decoded&&video.paused&&!pending&&!autoplayBlocked) {
        pending=true;const current=url;
        Promise.resolve(video.play()).then(()=>{
          if(url===current&&!running)video.pause();
        }).catch(()=>{
          if(url===current){autoplayBlocked=true;video.hidden=true;note("error");}
        }).finally(()=>{if(url===current)pending=false;});
      }
    }
    function close() {
      if(closed)return;
      closed=true;++revision;++operation;resetMedia();
      video.removeEventListener("loadeddata",hasFrame);
      video.removeEventListener("seeked",hasFrame);
      video.removeEventListener("error",badFrame);
      dbPromise?.then(conn=>conn.close(),()=>{});
    }
    return {setKey:refresh,import:importClip,remove,step,close};
  }

  function mount(S) {
    const P = S.Player;
    const host = document.createElement("div");
    host.id = "spicy-glow";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = ui; // Only static extension markup. All track data uses textContent.
    const $ = s => root.querySelector(s), all = s => [...root.querySelectorAll(s)];
    const stage = $(".stage"), panel = $(".panel"), wall = $(".wall");
    const thread=$(".conversation"), edge=$(".edge"), wheel=$(".edge-wheel");
    const coverVideo=$(".cover-video"), coverStatus=$(".cover-status");
    const coverPreview=window.SpicyCoverMotionPreview?.mount(coverVideo);
    const coverModule=coverPreview || mountLocalCover(coverVideo,state=>{
      wall.classList.toggle("playing-cover",state==="ready");
      coverStatus.textContent=({none:"No clip saved for this cover",loading:"Loading local cover clip…",
        ready:"Local cover clip ready",off:"Local clip saved · showing artwork",error:"Clip unavailable · showing artwork"})[state];
    });
    coverVideo.classList.toggle("local",!coverPreview);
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
    let active = true, mode = "", track = "", coverKey="", pendingCoverKey="";
    let serial = 0, lookup, lines = [], albumHue = "#9273ff";
    function syncCoverKey(item) {
      if(coverPreview)return;
      // Prefer the exact album URI; never match an edition by its title.
      const album=[item?.metadata?.album_uri,item?.album?.uri].find(uri=>/^spotify:album:[a-z0-9]{22}$/i.test(uri));
      const uri=item?.uri;
      const next=album||(/^spotify:track:[a-z0-9]{22}$/i.test(uri)?uri:"");
      if(next===coverKey)return;
      coverKey=next;pendingCoverKey="";coverModule.setKey(next);
      $(".panel [data-do=cover-import]").disabled=!next;
      $(".panel [data-do=cover-remove]").disabled=!next;
    }
    async function importCover() {
      const el=$(".cover-file"), file=el.files[0], key=pendingCoverKey;
      el.value="";pendingCoverKey="";
      if(!file||!key||key!==coverKey)return;
      if(!await coverModule.import(file,key)&&active&&key===coverKey)
        S.showNotification?.("Choose a playable MP4 or WebM cover clip under 30 MB.");
      videoStep();
    }
    let cursor = -2, seen = 0, wordNodes = [], kineticNodes = [], kineticSeen = 0, lyricLead = 0, lastMs = -1, lastFrame = 0, lastPoll = -Infinity;
    let lastClock = "", lastPlaying, lastMute, frame, idleFrame, playhead = 0, delay1, delay2, idle;
    let source = "", pendingFileTrack = "", dragging = false;
    let rotor=null, rotorStyle="", rotorPeriod=0, rotorRun=false, textureKey="", edgeDiameter=0;
    let lastNeonTrack="", dirtyNeonPosition=true;
    const budget={light:false,elapsed:0,frames:0,misses:0,bad:0,good:0};
    let lastRefresh=NaN, activeLight=false;
    function setPerformance(light) {
      activeLight=light;
      stage.classList.toggle("light-render",light);
      $(".render-mode-note").textContent=opts.renderMode==="auto"?
        ("Auto is using "+(light?"Light":"Full")+" effects."):((light?"Light":"Full")+" effects selected.");
    }
    function resetSampling() {
      lastRefresh=NaN;budget.elapsed=0;budget.frames=0;budget.misses=0;budget.bad=0;budget.good=0;
    }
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
      const diameter=Math.ceil(Math.hypot(w,h))+4;
      if(diameter!==edgeDiameter){edgeDiameter=diameter;edge.style.setProperty("--edge-diameter",diameter+"px");}
      fit();
    }

    // Both side colours paint directly in CSS, even if a mask or compositor animation is unavailable.
    function setNeonPalette() {
      const [a,b=a]=neonColors(opts,albumHue), signature=a+"/"+b;
      if(signature===textureKey)return;
      edge.style.setProperty("--neon-a",a);
      edge.style.setProperty("--neon-b",b);
      wheel.style.backgroundImage=neonGradient(a,b);
      $(".swatch-a").style.backgroundColor=a;
      $(".swatch-b").style.backgroundColor=b;
      $(".swatch-b").hidden=a===b;
      $(".neon-pair-value").textContent=a.toUpperCase()+(a===b?"":" + "+b.toUpperCase());
      textureKey=signature;
    }
    function syncNeon(pos,run) {
      const shown=opts.glow>0;
      if(edge.hidden===shown)edge.hidden=!shown;
      setNeonPalette();
      const allow=shown&&motion()&&!document.hidden;
      if(!allow){
        if(rotor) { if(shown&&document.hidden&&rotorRun)rotor.pause(); else if(!shown||!motion()){rotor.cancel();rotor=null;} }
        rotorRun=false;dirtyNeonPosition=true;return;
      }
      if(!wheel.animate||!CSS.supports("mask-image","linear-gradient(black,transparent)"))return;
      const speed=opts.neon, period=neonPeriod(speed,total());
      if(!rotor||speed!==rotorStyle||Math.abs(period-rotorPeriod)>.5) {
        rotor?.cancel();
        rotor=wheel.animate([{transform:"rotate(0turn)"},{transform:"rotate(1turn)"}],
          {duration:period,iterations:Infinity,easing:"linear"});
        rotor.pause();rotorPeriod=period;rotorStyle=speed;rotorRun=false;dirtyNeonPosition=true;
      }
      const phase=Math.max(0,pos)%period, dt=Math.abs((Number(rotor.currentTime)||0)%period-phase);
      if(speed==="normal"&&(dirtyNeonPosition||track!==lastNeonTrack||Math.min(dt,period-dt)>(run?105:10)))rotor.currentTime=phase;
      if(run!==rotorRun){if(run)rotor.play();else rotor.pause();rotorRun=run;}
      lastNeonTrack=track;dirtyNeonPosition=false;
    }

    function fit() {
      thread.style.fontSize = "";
      const priors = [...thread.querySelectorAll(".prior")];
      for (const prior of priors) prior.hidden = false;
      if (!thread.childElementCount || mode !== "live") return;
      const max = stage.clientHeight * (opts.clock ? .395 : .58);
      let size = parseFloat(getComputedStyle(thread).fontSize);
      const height=thread.offsetHeight;
      if(height>max) {
        size=Math.max(12,size*max/height*.97);
        thread.style.fontSize=size+"px";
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
        const kinetic=opts.lyricAnimation==="kinetic";
        // Joined scripts keep inline shaping; avoid forcing every character into a separate text box.
        const joined=/[\u0590-\u08ff\u0900-\u0dff\u1780-\u17ff]/u.test(line.text);
        const heroIndex=kinetic ? line.words.reduce((best,item,i)=>graphemes(item.word.trim()).length>graphemes(line.words[best]?.word.trim()||"").length?i:best,0) : -1;
        for (const [index,{word,at}] of line.words.entries()) {
          const before = word.match(/^\s*/u)[0], after = word.match(/\s*$/u)[0];
          shown.append(before);
          if(kinetic) {
            const token=document.createElement("span");
            const hero=index===heroIndex;
            token.className=hero?"kinetic-word hero":"kinetic-word";
            token.textContent=word.trim();
            kineticNodes.push({token,at,side:index%2===0?1:-1,hero,anim:null});
            shown.append(token,after);
            continue;
          }
          const chars=graphemes(word.trim()), packet=document.createElement("span");
          packet.className=chars.length>15?"letter-run long":"letter-run";
          for (const letter of chars) {
            const span = document.createElement("span");
            span.className = joined ? "letter joined" : "letter";
            span.textContent = letter;
            packet.append(span);
            wordNodes.push(span);
          }
          shown.append(packet,after);
        }
        group.append(shown);
        phrase.append(group);
      }
      return box;
    }

    function changeLine(i, jump) {
      const boxStyle=opts.boxStyle;
      const animateChange = !jump && motion() && playing();
      const positions = new Map();
      if (animateChange) for (const box of thread.children)
        if (!box.hidden) positions.set(box.dataset.lyricIndex,box.getBoundingClientRect());
      const rows = threadRows(lines,i,opts.mode);
      cursor = i;
      const available=lines[i+1] && lines[i] ? lines[i+1].at-lines[i].at : Infinity;
      lyricLead=boxStyle==="bubble" ? bubbleLead(available,animateChange) : 0;
      seen = 0;
      wordNodes = [];
      for(const node of kineticNodes)node.anim?.cancel();
      kineticNodes = []; kineticSeen=0;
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
      const nextRects=new Map([...thread.children].filter(node=>node!==box&&!node.hidden).map(node=>[node,node.getBoundingClientRect()]));
      for (const prior of thread.children) {
        const from = positions.get(prior.dataset.lyricIndex);
        if (!from?.height || prior.hidden || prior === box) continue;
        const to = nextRects.get(prior);
        animate(prior,[{ transform:"translate("+(from.left-to.left)+"px,"+(from.bottom-to.bottom)+"px)" },
          { transform:"translateY(-.06em)",offset:.81 },{ transform:"none" }], boxStyle==="bubble"?265:boxStyle==="slide"?470:410,"cubic-bezier(.16,1,.3,1)");
        if (prior.classList.contains("map") && Number(prior.dataset.lyricIndex) === i-1)
          animate(prior.querySelector(".tile"),[{transform:"scaleY(1.32)"},{transform:"scaleY(1)"}],230,"cubic-bezier(.23,.8,.26,1)");
      }
      const arrival=entrance(type,available,boxStyle);
      box.dataset.entrance = boxStyle;
      animate(box,arrival.frames,arrival.duration,arrival.easing||"cubic-bezier(.22,.62,.26,1)");
      if (type === "map") {
        animate(box.querySelector(".pin"),[{opacity:0,scale:.25},{opacity:1,scale:1.15},{scale:1}],355,undefined,boxStyle==="glass" ? Math.round(arrival.duration*.52) : 160);
        animate(box.querySelector(".place"),[{opacity:0,transform:"translateY(.7em)"},{opacity:1,transform:"none"}],265,undefined,boxStyle==="glass" ? Math.round(arrival.duration*.66) : 280);
      }
    }

    function renderLyrics(pos) {
      if (mode !== "live" || !lines.length) return;
      const time = pos + opts.offset, i = indexAt(lines, time), line = lines[i];
      const jump = cursor === -2 || time < lastMs - 80 || Math.abs(time - lastMs) > 550;
      lastMs = time;
      if (cursor !== i) changeLine(i, jump);
      if (!line || line.rest) return;
      if (opts.lyricAnimation==="kinetic") {
        const relative=time-(jump?0:lyricLead), moving=motion();
        const count=moving?indexAt(kineticNodes,relative)+1:kineticNodes.length;
        const snap=jump||!playing();
        while(kineticSeen>count) {
          const node=kineticNodes[--kineticSeen];
          node.anim?.cancel(); node.anim=null; node.token.classList.remove("read");
        }
        if(snap) for(let j=0;j<kineticSeen;j++) {
          const node=kineticNodes[j]; node.anim?.cancel(); node.anim=null;
        }
        while(kineticSeen<count) {
          const node=kineticNodes[kineticSeen++];
          node.token.classList.add("read");
          if(!snap&&moving){
            const keyframes=[0,.19,.38,.66,1].map(offset=>{
              const [alpha,x,y,scale,tilt]=kineticPose(offset*440,node.side,node.hero);
              return {offset,opacity:offset===0?0:offset===1?1:alpha,
                transform:offset===1?"none":"translate3d("+x+"em,"+y+"em,0) rotate("+tilt+"deg) scale("+scale+")"};
            });
            node.anim=animate(node.token,keyframes,440,"linear");
          }
        }
        return;
      }
      const limit = motion() ? (indexAt(line.letters,time-(jump?0:lyricLead)) + 1) : line.letters.length;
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
          if (mode === "live" && img.classList.contains("art")) animate(img,[{opacity:0},{opacity:1}],360);
        });
      };
      probe.onerror = () => { if (version === artSerial) artUrl = ""; };
      probe.src = artUrl;
    }
    async function color(uri) {
      try {
        const colors = await S.colorExtractor?.(uri);
        if (!active || track !== uri) return;
        const hex = String(colors?.VIBRANT || colors?.PROMINENT || "").replace(/^#/, "");
        if (/^[0-9a-f]{6}$/i.test(hex)) albumHue = "#" + hex;
        syncNeon(msNow(),playing());
      } catch {}
    }
    function syncTrack(force = false) {
      if (!active) return;
      const item = P.data?.item, uri = item?.uri || "", meta = item?.metadata || {};
      syncCoverKey(item);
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
        albumHue = "#9273ff"; dirtyNeonPosition=true;
        if (id && opts.accent === "art") color(uri);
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
        dirtyNeonPosition=true;
        lastPlaying = run;
        resetSampling();
        stage.classList.toggle("pause", !run);
        for (const b of all(".play")) b.innerHTML = icon(run ? "pause" : "play");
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
      const enabled=motion() && opts.coverMotion;
      if (!force && (!enabled || pos === lastCoverPos)) return;
      lastCoverPos = pos;
      const [x,y,scale,,,,,,,tilt]=coverLayers(pos,enabled);
      wall.style.setProperty("--art-x",x.toFixed(3)+"%");
      wall.style.setProperty("--art-y",y.toFixed(3)+"%");
      wall.style.setProperty("--art-scale",scale.toFixed(5));
      wall.style.setProperty("--art-rot",tilt.toFixed(3)+"deg");
    }
    function videoStep(){coverModule?.step(msNow(),playing(),opts.artSource==="video"&&motion());}
    function scheduleFrame() {
      cancelAnimationFrame(frame); clearTimeout(idleFrame);
      if(!active||document.hidden)return;
      if(lastPlaying&&motion()) frame=requestAnimationFrame(tick);
      else idleFrame=setTimeout(()=>tick(performance.now()),160);
    }
    function wakeFrame() {
      cancelAnimationFrame(frame); clearTimeout(idleFrame);
      if(active&&!document.hidden)frame=requestAnimationFrame(tick);
    }
    listen(document,"visibilitychange",()=>{videoStep();syncNeon(msNow(),playing());lastPoll=-Infinity;lastFrame=-Infinity;resetSampling();wakeFrame();});

    function tick(now) {
      if (!active) return;
      if (!document.hidden) {
        if (now - lastPoll >= 200) {
          syncTrack();
          status(); videoStep(); syncNeon(msNow(),lastPlaying);
          lastPoll = now;
        }
        if(opts.renderMode==="auto"&&lastPlaying&&motion()&&mode==="live"&&panel.hidden) {
          if(Number.isFinite(lastRefresh)) {
            const light=renderSample(budget,now-lastRefresh);
            if(light!==activeLight)setPerformance(light);
          }
          lastRefresh=now;
        } else if(Number.isFinite(lastRefresh))resetSampling();
        if (now - lastFrame >= (lastPlaying && motion() ? 14 : 48)) {
          lastFrame = now;
          playhead = msNow();
          renderLyrics(playhead);
          if (now-lastCoverFrame>=(activeLight?62:24)) { updateCover(playhead); lastCoverFrame=now; }
        }
      }
      scheduleFrame();
    }
    function save() {
      try { localStorage.setItem(KEY, JSON.stringify(opts)); } catch {}
    }
    function apply(key) {
      if(["accent","neonA","neonB","neonPair"].includes(key)&&!opts.glow)opts.glow=76;
      for (const el of all("[data-opt]")) {
        const val = opts[el.dataset.opt];
        if (el.type === "checkbox") el.checked = val;
        else if(el.dataset.opt!==key||el.value!==String(val))el.value=val;
      }
      $(".clock").hidden = !opts.clock;
      $(".rail").hidden = !opts.rail;
      $(".seek").hidden = !opts.timeline;
      if (!opts.timeline) dragging = false;
      stage.classList.toggle("still", !motion());
      stage.classList.toggle("kinetic",opts.lyricAnimation==="kinetic");
      stage.style.setProperty("--shade", clamp(opts.shade,0,85) / 100);
      stage.style.setProperty("--glow", clamp(opts.glow,0,100) / 100);
      $(".sync-value").textContent = (opts.offset > 0 ? "+" : "") + opts.offset + " ms";
      if(!key||key==="lyricWidth") {
        const w=lyricWidths(opts.lyricWidth);
        stage.style.setProperty("--lyric-letter",w.letter.toFixed(4)+"em");
        stage.style.setProperty("--lyric-word",w.word.toFixed(4)+"em");
        stage.style.setProperty("--lyric-room",w.room.toFixed(2)+"vw");
        $(".width-value").textContent=w.pct+"%";
        if(key)fit();
      }
      for (const n of ["clock","glow"]) $(".dock [data-do=" + n + "]").setAttribute("aria-pressed", String(!!opts[n]));
      if (key === "accent" && opts.accent === "art" && track.startsWith("spotify:track:")) color(track);
      if (!key || key === "clock") resize();
      if (!key || key === "reduce" || key === "coverMotion") updateCover(msNow(),true);
      if(!key||key==="renderMode"){
        if(key)resetSampling();
        setPerformance(opts.renderMode==="light"||opts.renderMode==="auto"&&budget.light);
      }
      $(".pair-picker").hidden=opts.accent!=="mix";
      $(".color-a").hidden=!(opts.accent==="custom"||opts.accent==="mix"&&opts.neonPair==="custom");
      $(".color-b").hidden=!(opts.accent==="mix"&&opts.neonPair==="custom");
      if(!key||["neon","accent","glow","neonA","neonB","neonPair","reduce"].includes(key))syncNeon(msNow(),playing());
      if (!key || ["mode","offset","reduce","lyricAnimation"].includes(key)) {
        cursor = -2;
        renderLyrics(msNow());
      }
      if (!motion()) for (const a of animations) a.cancel();
      if(!key || key==="artSource" || key==="reduce") videoStep();
      if (key === "lrclib" && source !== "Local LRC") syncTrack(true);
      if(!key||key==="reduce"||key==="renderMode")wakeFrame();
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
      dirtyNeonPosition=true;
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
      "cover-import":() => { pendingCoverKey=coverKey; $(".cover-file")?.click(); },
      "cover-remove":async() => {
        if(coverKey&&!await coverModule.remove())S.showNotification?.("Could not remove the saved cover clip.");
      },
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
      if (e.detail && !["import","cover-import"].includes(action)) stage.focus({preventScroll:true});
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
    if(!coverPreview)listen($(".cover-file"),"change",importCover);
    if(window.__spicyglow_fixture)listen(window,"spicy-box-style",event=>{
      if(boxOptions.includes(event.detail)){opts.boxStyle=event.detail;apply("boxStyle");}
    });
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
    const update = () => { if (active) { syncTrack(); videoStep(); syncNeon(msNow(),playing()); lastPoll = -Infinity; wakeFrame(); } };
    P.addEventListener?.("songchange",update);
    P.addEventListener?.("onplaypause",update);
    function close() {
      if (!active) return;
      active = false; serial++;
      lookup?.abort(); life.abort();
      P.removeEventListener?.("songchange",update);
      P.removeEventListener?.("onplaypause",update);
      stopIntro(); clearTimeout(idle); clearTimeout(idleFrame); cancelAnimationFrame(frame); rotor?.cancel(); coverModule?.close();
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
