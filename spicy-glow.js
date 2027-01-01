// NAME: SpicyGlow
// AUTHOR: SpicyGlow contributors
// DESCRIPTION: A fullscreen conversation in sync with the current track.
// VERSION: 1.5.24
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
  // Local TTML only. No document nodes or styles enter the player.
  function cueTime(value) {
    const t=String(value??"").trim();
    const offset=/^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(t);
    if(offset)return Math.round(Number(offset[1])*({ms:1,s:1000,m:60000,h:3600000})[offset[2]]);
    const clock=/^(?:(\d+):)?(\d{1,3}):([0-5]?\d(?:\.\d+)?)$/.exec(t);
    if(!clock||clock[1]&&+clock[2]>=60)return NaN;
    return Math.round(((+clock[1]||0)*3600+Number(clock[2])*60+Number(clock[3]))*1000);
  }
  function parseTTML(input){
    if(/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(input))return [];
    const xml=new DOMParser().parseFromString(input,"application/xml");
    if(xml.documentElement.localName!=="tt"||xml.querySelector("parsererror"))return [];
    const time=(node,key)=>cueTime(node.getAttribute(key));
    const rows=[],backing=[];
    const isBacking=node=>Array.from(node.attributes||[]).some(a=>a.localName==="role"&&a.value.split(/\s+/).includes("x-bg"));
    for(const line of Array.from(xml.getElementsByTagNameNS("*","p"))){
      const begin=time(line,"begin"),duration=time(line,"dur");
      const parts=[],voices=[];
      function visit(node,at,depth,until=NaN){
        if(depth>32)throw Error("Nested too deeply");
        if(node.nodeType===3||node.nodeType===4){
          parts.push({at,end:until,word:node.data.replace(/\s+/g," ")});return;
        }
        if(node!==line&&isBacking(node)){
          const first=node.querySelector("[begin]");
          const start=time(node,"begin");
          voices.push({text:node.textContent.trim(),at:Number.isFinite(start)?start:first?time(first,"begin"):begin,end:time(node,"end")});
          return;
        }
        if(node.localName==="br"){parts.push({at,word:" "});return;}
        if(node!==line&&node.localName!=="span")return;
        const start=node===line?NaN:time(node,"begin");
        const stop=node===line?NaN:time(node,"end");
        for(const child of node.childNodes)visit(child,Number.isFinite(start)?start:at,depth+1,Number.isFinite(stop)?stop:until);
      }
      visit(line,NaN,0);
      const at=Number.isFinite(begin)?begin:parts.find(t=>Number.isFinite(t.at))?.at;
      if(!Number.isFinite(at))continue;
      const tokens=[];
      // Some exporters use absolute word clocks, others offsets from the line.
      const relative=parts.some(t=>t.word.trim()&&t.at<at);
      for(const part of parts){
        const word=part.word,prev=tokens.at(-1);
        const start=Number.isFinite(part.at)?part.at+(relative?at:0):at;
        if(prev&&(!word.trim()||prev.at===start))prev.word+=word;
        else if(word.trim())tokens.push({at:start,word,end:part.end+(relative?at:0)});
      }
      for(const voice of voices){
        if(voice.at<at){voice.at+=at;voice.end+=at;}
      }
      const end=time(line,"end");
      const text=tokens.map(t=>t.word).join("").trim();
      if(isBacking(line)){backing.push({at,end,text});continue;}
      rows.push({at,end:Number.isFinite(end)?end:at+duration,text,voices,
        tokens:parts.every(t=>!t.word.trim()||Number.isFinite(t.at))?tokens:[]});
    }
    if(backing.length){
      rows.sort((a,b)=>a.at-b.at);
      for(const voice of backing){
        const row=rows[indexAt(rows,voice.at)];
        if(row&&!(row.end<=voice.at))row.voices.push(voice);
      }
    }
    return rows;
  }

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
      out.push({ at:r.at,end,text,words,...(r.voices?.length?{voices:r.voices}:{}), letters:letterCues(words,end), timed: !!timed, n: count++ });
    }
    // Anchor the sequence on the first matching phrase, even when a
    // recording includes extra vocal lines before the conversation.
    const anchor = out.find(l => !l.rest && /\b(broke my heart|central park|new york)\b/i.test(l.text));
    if (anchor) {
      for (const l of out) if (!l.rest) l.phase = ((l.n - anchor.n + 2) % 6 + 6) % 6;
    }
    return out;
  }

  const lyricRoute=[[112,91],[168,91],[211,71],[267,71],[310,55],[355,55],[411,42],[474,42]];
  const routeLengths=lyricRoute.slice(1).map((p,i)=>Math.hypot(p[0]-lyricRoute[i][0],p[1]-lyricRoute[i][1]));
  const routeTotal=routeLengths.reduce((a,b)=>a+b,0);
  function lyricRoutePoint(progress){
    let d=clamp(progress,0,1)*routeTotal;
    for(let i=0;i<routeLengths.length;i++){
      const n=routeLengths[i];
      if(d<=n||i===routeLengths.length-1)return lyricRoute[i].map((v,j)=>v+(lyricRoute[i+1][j]-v)*clamp(d/n,0,1));
      d-=n;
    }
    return lyricRoute.at(-1);
  }
  function lyricMapLabel(text){
    if(/\b(central park|new york|nyc)\b/i.test(text))return "Central Park, New York";
    if(/\blondon\b/i.test(text))return "City of London";
    if(/\bparis\b/i.test(text))return "Paris city centre";
    return "Illustrative route";
  }
  function mapStyles(lines,mode){
    let count=0;
    return lines.map(line=>kind(line,mode)==="map"?(count++%2?"classic":"route"):"");
  }
  function groupedBounceWindow(words,index,lineEnd,lastPulse=-Infinity){
    const at=words[index]?.at;
    if(!Number.isFinite(at)||(index+1)%3!==0||at-lastPulse<310||at-words[0].at<135) return 0;
    const next=words[index+3]?.at??lineEnd;
    const window=Math.min(next,lineEnd)-at;
    return window>=125?window:0;
  }
  function boxWordBounce(gap, map=false, light=false){
    const duration=Math.min(light?235:280,Math.max(0,gap*.94));
    const lift=map?(light?.018:.027):(light?.024:.037);
    const scale=map?(light?1.001:1.003):(light?1.002:1.005);
    return {duration,frames:[
      {translate:"0 0",scale:"1 1",easing:"cubic-bezier(.42,0,.58,1)"},
      {translate:"0 -"+lift+"em",scale:scale+" "+(1+(scale-1)*.62),offset:.46,easing:"cubic-bezier(.42,0,.58,1)"},
      {translate:"0 0",scale:"1 1"}
    ]};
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

  // Each timed word gets a light upward entrance; no per-letter layout reads.
  const kineticStops=[[0,0,.34],[.28,.84,.09],[.52,1,-.025],[.78,1,-.006],[1,1,0]];
  function kineticDuration(hero=false,gap=Infinity){return Math.min(hero?345:330,Math.max(110,gap*.9));}
  function kineticPose(age,side=1,hero=false,enabled=true) {
    if(!enabled)return [1,0,0,1,0];
    const t=clamp(age/kineticDuration(hero),0,1);
    const j=kineticStops.findIndex(s=>s[0]>=t);
    if(j<=0)return [0,0,.34,1,0];
    const lo=kineticStops[j-1],hi=kineticStops[j],f=ease((t-lo[0])/(hi[0]-lo[0]));
    const [alpha,y]=lo.slice(1).map((v,i)=>v+(hi[i+1]-v)*f);
    return [alpha,0,y,1,0];
  }
  // Match the vertical velocity on either side of each waypoint. The
  // word slows to zero only at its crest and again at the baseline.
  const riseCurves=[
    "cubic-bezier(.27,.24,.65,.74)",
    "cubic-bezier(.30,.415,.66,1)",
    "cubic-bezier(.33,0,.67,.79)",
    "cubic-bezier(.33,.56,.67,1)"
  ];
  function wordRiseFrames(hero=false) {
    return kineticStops.map(([offset,opacity,y],i)=>({
      offset,opacity,transform:offset===1?"none":"translate3d(0,"+y+"em,0)",
      easing:riseCurves[i]||"linear"
    }));
  }
  function coverLayers(pos,enabled=true) {
    if (!enabled) return [0,0,1,0,0,1.21,0,0,1.18,0];
    const t=Math.max(0,pos)/1000, wave=(period,phase=0)=>Math.sin(t*Math.PI*2/period+phase);
    return [1.35*wave(24),0.75*wave(19,.5),1.028+.010*wave(22),
      -4.1*wave(30,.9),-2.55*wave(24,.8),1.23+.033*wave(26),
      4.8*wave(32,.45),-2.2*wave(21,.2),1.2+.036*wave(28,.6),0.85*wave(35,.35)];
  }
  // Compute only the active media layer's transform. Native video keeps its
  // own frame rate; fitting the complete image never adds moving crop/zoom.
  function coverDriftTransform(pos,enabled,framing,isVideo,mini,w,h) {
    if(framing==="full" || isVideo&&(framing==="top"||framing==="fit"))return null;
    if(!enabled)return "translate3d(0,0,0)";
    if(framing==="top") {
      const k=1.021-.020*Math.cos(Math.max(0,pos)/1000*Math.PI*2/9);
      return "scale("+k.toFixed(5)+")";
    }
    const [x,y,scale,,,,,,,tilt]=coverLayers(pos,true);
    if(mini&&!isVideo)return "scale("+scale.toFixed(5)+")";
    const zoom=canvasDriftScale(w,h,x,y,tilt,scale);
    return "translate3d("+x.toFixed(3)+"%,"+y.toFixed(3)+"%,0) rotate("+tilt.toFixed(3)+"deg) scale("+zoom.toFixed(5)+")";
  }
  function canvasFraming(mode,extra,x,y) {
    if(!["fill","fit","trim","full","top"].includes(mode))mode="fill";
    if(mode==="top")return {mode,zoom:1,x:50,y:0,panX:0,panY:0};
    if(mode==="fit"||mode==="full")return {mode,zoom:1,x:50,y:50,panX:0,panY:0};
    const zoom=((mode==="trim"?128:100)+clamp(Number.isFinite(extra)?extra:0,0,100))/100;
    x=clamp(Number.isFinite(x)?x:50,0,100);y=clamp(Number.isFinite(y)?y:50,0,100);
    return {mode,zoom,x,y,panX:(50-x)*(zoom-1),panY:(50-y)*(zoom-1)};
  }
  function coverReveal(from,to){
    if(!(from.width>0&&from.height>0&&to.width>0&&to.height>0))return null;
    const x=Math.min(from.width/to.width,.99),y=Math.min(from.height/to.height,.99);
    const cx=clamp((from.left+from.width/2-to.left)/to.width,x/2,1-x/2);
    const cy=clamp((from.top+from.height/2-to.top)/to.height,y/2,1-y/2);
    const gap=[cy-y/2,1-cx-x/2,1-cy-y/2,cx-x/2];
    return {duration:430,from:"inset("+gap.map(p=>(100*p).toFixed(3)+"%").join(" ")+" round 4vmin)",to:"inset(0% 0% 0% 0% round 0vmin)"};
  }
  function edgeSweepRate(mode){return 1/(mode==="ultra"?1.85:mode==="strong"?2.8:3.15);}
  function canvasDriftScale(w,h,x,y,tilt,scale) {
    if(!(w>0&&h>0))return scale;
    const angle=tilt*Math.PI/180, c=Math.cos(angle), s=Math.sin(angle);
    const dx=w*x/100,dy=h*y/100;
    // Inverse the translation and rotation at the viewport corners. Keep
    // aspect ratio intact while preventing drift from revealing the wall.
    return Math.max(scale,
      Math.abs(c)+Math.abs(s)*h/w+2*Math.abs(c*dx+s*dy)/w+.0005,
      Math.abs(c)+Math.abs(s)*w/h+2*Math.abs(-s*dx+c*dy)/h+.0005);
  }

  const songLyricKey=uri=>typeof uri==="string"&&/^spotify:track:[A-Za-z0-9]{22}$/.test(uri)?uri:"";
  function lyricPrefs(offset,lyricWidth){
    return {offset:Number.isFinite(offset)?clamp(Math.round(offset),-2500,2500):0,
      lyricWidth:Number.isFinite(lyricWidth)?clamp(Math.round(lyricWidth),85,175):100};
  }
  function lyricSongStore(storage){
    const key="spicyGlow.lyricSongs.v1";
    let cached=new Map();
    try{
      const saved=JSON.parse(storage.getItem(key)||"[]");
      if(Array.isArray(saved))for(const row of saved.slice(-500)){
        if(Array.isArray(row)&&songLyricKey(row[0])&&Number.isFinite(row[1]?.offset)&&Number.isFinite(row[1]?.lyricWidth))
          cached.set(row[0],lyricPrefs(row[1].offset,row[1].lyricWidth));
      }
    }catch{}
    const write=next=>{
      try{storage.setItem(key,JSON.stringify([...next]));cached=next;return true;}catch{return false;}
    };
    return {
      get(uri){const value=cached.get(songLyricKey(uri));return value?{...value}:null;},
      save(uri,prefs){
        const id=songLyricKey(uri);if(!id)return false;
        const next=new Map(cached);next.delete(id);next.set(id,lyricPrefs(prefs.offset,prefs.lyricWidth));
        if(next.size>500)next.delete(next.keys().next().value);
        return write(next);
      },
      clear(uri){
        const id=songLyricKey(uri);if(!id)return false;
        if(!cached.has(id))return true;
        const next=new Map(cached);next.delete(id);return write(next);
      }
    };
  }
  function lyricWidths(value) {
    const pct=clamp(Number.isFinite(value)?value:100,85,135), delta=(pct-100)/100;
    return {pct, letter:-.021+.045*delta, word:.055*delta, room:delta*14};
  }
  const boxOptions=["bubble"];
  const neonPresets={aurora:["#7b5cff","#36e6cf"], candy:["#ff53bf","#52cdff"], sunset:["#ff4d73","#ffb057"]};
  function colorValue(hex,fallback="#805bff") { return /^#[0-9a-f]{6}$/i.test(hex)?hex.toLowerCase():fallback; }
  function neonColors(opts,album) {
    if(opts.theme==="mono")return ["#c5cbd5","#eeebe3"];
    if(opts.accent==="art")return [colorValue(album)];
    if(opts.accent==="custom")return [colorValue(opts.neonA)];
    if(opts.accent==="mix")return Object.hasOwn(neonPresets,opts.neonPair)?neonPresets[opts.neonPair]:
      [colorValue(opts.neonA),colorValue(opts.neonB,"#31d8ed")];
    return ["#805bff"];
  }
  function neonGradient(a,b=a) {
    a=colorValue(a);b=colorValue(b,a);
    return "conic-gradient(from 0deg,transparent 0deg,"+a+"24 30deg,"+a+"70 67deg,"+a+"d8 108deg,"+a+
      "f2 126deg,"+b+"f0 144deg,"+b+"be 171deg,"+b+"60 211deg,"+b+"22 252deg,transparent 300deg)";
  }
  function neonPeriod(speed,duration) {
    if(speed==="strong")return 1000/.52;
    if(speed==="ultra")return 1000/.92;
    return Math.max(400,duration>0?duration/12:1000/.07);
  }
  function neonPhaseCorrection(position,current,period) {
    const phase=((position%period)+period)%period;
    const diff=((phase-((current%period)+period)%period+period*1.5)%period)-period*.5;
    return { phase, rate:1+(Math.abs(diff)<35?0:clamp(diff/(period*.28),-.035,.035)) };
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
    if(style==="bubble")return {duration:limit(map?520:460),easing:"linear",frames:[
      {opacity:0,transform:"translate3d("+(side*.5)+"em,.6em,0) scale(.18,.18)",easing:"cubic-bezier(.2,.9,.25,1)"},
      {opacity:1,transform:"translate3d(0,-.03em,0) scale(1.07,1.09)",offset:.55,easing:"cubic-bezier(.3,0,.4,1)"},
      {opacity:1,transform:"translate3d(0,.01em,0) scale(.985,.98)",offset:.8,easing:"cubic-bezier(.3,0,.4,1)"},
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

  // Display frames Spotify is already presenting in its Canvas component.
  // No media URL is fetched, shared, logged, exported, read back, or saved.
  const canvasRoot = '[data-testid="canvas-renderer"], [data-testid="canvas-container"], .canvasVideoContainerNPV, [class*="canvasVideoContainerNPV"]';
  const nowPlayingPanel = '[data-testid="NPV_Panel_OpenDiv"], [data-testid="now-playing-view"], [data-testid="now-playing-view-content"], aside[aria-label="Now playing view" i], .main-nowPlayingView-content';
  const nativeCanvasSelector = [
    'video[data-testid="canvas-renderer"]', 'video[data-testid="canvas-container"]',
    'video.canvasVideoContainerNPV', '[data-testid="canvas-renderer"] video',
    '[data-testid="canvas-container"] video', '[class*="canvasVideoContainerNPV"] video',
    '[data-testid="NPV_Panel_OpenDiv"] video', '.Root__right-sidebar video',
    ...nowPlayingPanel.split(',').map(selector=>selector.trim()+' video')
  ].join(",");
  const spotifyTrackUri = /^spotify:track:[a-z0-9]{22}$/i;
  function looksLikeSpotifyCanvas(value) {
    try {
      const u=new URL(value);
      return u.origin==="https://canvaz.scdn.co"&&!u.username&&!u.password&&/\.cnvs\.mp4$/i.test(u.pathname);
    } catch {return false;}
  }
  function findNativeCanvas(doc, uri) {
    if(!spotifyTrackUri.test(uri))return null;
    for(const native of doc.querySelectorAll(nativeCanvasSelector)){
      if(!native.isConnected||native.error||native.mediaKeys)continue;
      const media=native.currentSrc||native.srcObject;
      if(!media)continue;
      const explicit=!!native.closest(canvasRoot);
      const publicIdentity=looksLikeSpotifyCanvas(media);
      const withinPanel=!!native.closest(nowPlayingPanel);
      const duration=Number(native.duration);
      // Some builds use an unnamed loop inside the real Now Playing panel.
      // Recognize only short silent canvas-style media, not arbitrary videos.
      const shortSilent=withinPanel && duration>=2.8 && duration<=8.5 && !native.controls &&
        (native.muted||native.volume===0) && (native.loop||native.autoplay||!native.paused) &&
        (!native.audioTracks||native.audioTracks.length===0);
      if(!publicIdentity && !(explicit&&duration>0&&duration<=14) && !shortSilent)continue;
      const marker=native.closest("[data-track-uri]")?.getAttribute("data-track-uri");
      if(marker&&marker!==uri)continue;
      if(native.closest('[data-testid="music-video"], [data-testid="music-video-player"], [data-testid="audio-ad"], [data-testid="video-ad"]'))continue;
      return {surface:native,media,verified:marker===uri};
    }
    return null;
  }
  function directCanvasURL(match) {
    const n=match?.surface;
    if(!n||n.mediaKeys||typeof match.media!=="string"||n.currentSrc!==match.media)return "";
    // An already exposed, exact public Canvas URL only. Never reuse signed URLs,
    // credentials, blob URLs, or private endpoints for independent playback.
    return /^https:\/\/canvaz\.scdn\.co\/upload\/(?:artist|licensor)\/[a-z0-9]+\/video\/[a-z0-9-]+\.cnvs\.mp4$/i.test(match.media)
      ? match.media : "";
  }
  function mountNativeCanvas(mirror,onState,doc,getTrack,direct,getQuality=()=>"full"){
    const ctx=mirror.getContext("2d",{alpha:false});
    let track="", observed=null, previous=null, selected=null, rejected=null;
    let candidateAt=0, state="", pending=null, revision=0, lastPoll=-Infinity;
    let nextCopy=-Infinity,lastNative=NaN, lastNativeAt=0,lastDecodedFrame=NaN,lastDecodedAt=0,lastDrawAt=-Infinity;
    let fallbackURL="", fallbackTried=false, fallbackAt=0, fallbackTime=NaN, fallbackTick=0, runningDirect=false;
    let enabled=false, playing=false, closed=false;
    const same=(a,b)=>!!(a&&b&&a.surface===b.surface&&a.media===b.media);
    function note(next){if(state!==next){state=next;onState(next);}}
    function stop(){
      if(pending!==null)doc.defaultView.cancelAnimationFrame(pending);
      pending=null;
    }
    function clearDirect(){
      if(!direct)return;
      direct.hidden=true;runningDirect=false;fallbackTime=NaN;
      if(fallbackURL){direct.pause();direct.removeAttribute("src");direct.load();}
      fallbackURL="";
    }
    function clear(){
      stop();++revision;selected=null;mirror.hidden=true;lastPoll=-Infinity;lastNative=NaN;
      nextCopy=-Infinity;lastNativeAt=0;lastDecodedFrame=NaN;lastDecodedAt=0;lastDrawAt=-Infinity;fallbackTried=false;clearDirect();
      if(mirror.width!==1||mirror.height!==1){mirror.width=1;mirror.height=1;}
    }
    function draw(n){
      if(!ctx||n.mediaKeys||n.readyState<2||n.error||!n.videoWidth||!n.videoHeight)return false;
      const quality=getQuality();
      const maxSide=quality==="light"?480:quality==="auto"?600:720;
      const scale=Math.min(1,maxSide/Math.max(n.videoWidth,n.videoHeight));
      const w=Math.max(1,Math.round(n.videoWidth*scale)),h=Math.max(1,Math.round(n.videoHeight*scale));
      try{
        if(mirror.width!==w||mirror.height!==h){mirror.width=w;mirror.height=h;}
        ctx.drawImage(n,0,0,w,h);
        mirror.hidden=false;note("ready");return true;
      }catch{
        // If display is denied, do not switch to another way of obtaining frames.
        rejected=selected;clear();note("unavailable");return false;
      }
    }
    function startDirect(now){
      const url=directCanvasURL(selected);
      fallbackTried=true;
      if(!url||!direct){mirror.hidden=true;note("stalled");return;}
      fallbackURL=url;fallbackAt=now;fallbackTick=now;
      direct.muted=true;direct.loop=true;direct.src=url;
      const id=revision;
      try {
        Promise.resolve(direct.play()).catch(()=>{
          if(id===revision&&fallbackURL===url){clearDirect();mirror.hidden=true;note("stalled");}
        });
        note("recovering");
      } catch {clearDirect();mirror.hidden=true;note("stalled");}
    }
    function poll(now){
      if(!selected||closed||!enabled||doc.hidden)return;
      if(getTrack()!==track){previous=selected;clear();return;}
      const n=selected.surface;
      if(!n.isConnected||n.mediaKeys||n.error||(n.currentSrc||n.srcObject)!==selected.media){
        clear();note("unavailable");return;
      }
      // Skip work before querying the media API on high-refresh displays.
      const mode=getQuality();
      if(now-lastPoll<(fallbackURL?30:mode==="full"?15.5:7))return;
      if(mode!=="full"&&!fallbackURL&&now+.8<nextCopy)return;
      let decoded=NaN;
      try {
        const quality=n.getVideoPlaybackQuality?.();
        decoded=quality ? quality.totalVideoFrames-quality.droppedVideoFrames : Number(n.webkitDecodedFrameCount);
      } catch {}
      // Full can follow decoded frames; Auto and Light copy at most ~30/sec.
      // The legacy clock-only path is bounded independently.
      if(!Number.isFinite(decoded)&&now-lastPoll<30)return;
      lastPoll=now;
      if(fallbackURL){
        const t=direct.currentTime;
        if(direct.error||direct.mediaKeys){
          clearDirect();mirror.hidden=true;note("stalled");
        }else if(direct.readyState>=2&&Number.isFinite(t)){
          if(Number.isFinite(fallbackTime)&&Math.abs(t-fallbackTime)>.008){
            fallbackTick=now;mirror.hidden=true;direct.hidden=false;runningDirect=true;note("ready");
          }
          fallbackTime=t;
        }
        if(fallbackURL && (runningDirect?now-fallbackTick>1250:now-fallbackAt>2800)) {
          clearDirect();mirror.hidden=true;note("stalled");
        }
        if(fallbackURL)return;
      }
      const time=n.currentTime;
      if(n.readyState>=2&&Number.isFinite(time)){
        const changed=Number.isFinite(lastNative)&&Math.abs(time-lastNative)>.008;
        if(!Number.isFinite(lastNative)||changed) {lastNative=time;lastNativeAt=now;}
        // One decoded frame is not proof of motion. Keep still art until this
        // native playback clock demonstrably advances at least once.
        if(changed&&playing){
          // Media time can advance between decoded frames; avoid uploading
          // duplicate textures. A stalled/unsupported counter is not a reason
          // to freeze motion in an obscured native Spotify panel.
          const fresh=Number.isFinite(decoded)&&decoded!==lastDecodedFrame;
          // Keep a deadline across refresh jitter. Leave a fresh frame pending
          // until it is actually copied, even on 75/120/144 Hz displays.
          const fallback=!Number.isFinite(decoded)||now-lastDecodedAt>=240;
          if((fresh||(fallback&&now-lastDrawAt>=30))&&draw(n)){
            lastDrawAt=now;
            if(fresh){lastDecodedFrame=decoded;lastDecodedAt=now;}
            nextCopy=mode==="full"?-Infinity:Math.max(now+1000/60,nextCopy+1000/30);
          }
        }
      }
      if(selected&&playing&&now-lastNativeAt>850){
        mirror.hidden=true;
        if(!fallbackTried)startDirect(now);
        else note("stalled");
      }
    }
    function schedule(){
      if(!selected||pending!==null||!playing||!enabled||doc.hidden||closed)return;
      // Compositor callbacks can stop when Spotify's native visual is covered,
      // even as its decoder/playhead moves. Poll the same element instead.
      pending=doc.defaultView.requestAnimationFrame(now=>{pending=null;poll(now);schedule();});
    }
    function step(uri,isPlaying,on,now){
      if(closed)return;
      if(uri!==track){
        previous=selected||observed||previous;observed=null;rejected=null;track=uri;clear();
      }
      if(playing&&!isPlaying)++revision; // pause can reject an earlier play() after resume
      const resumed=isPlaying&&!playing;enabled=on;playing=isPlaying;
      if(!on){clear();observed=null;note("off");return;}
      if(!ctx){note("unavailable");return;}
      const match=findNativeCanvas(doc,uri);
      if(!match||same(match,rejected)||(same(match,previous)&&!match.verified)){
        // A still-connected established source can briefly lose decoded frame
        // readiness when obscured. Allow the watchdog to recover that source.
        const s=selected?.surface;
        if(!match&&s?.isConnected&&!s.error&&!s.mediaKeys&&(s.currentSrc||s.srcObject)===selected.media){
          if(playing){poll(now);schedule();}else{stop();if(fallbackURL)direct.pause();}
          return;
        }
        if(selected)clear();observed=null;
        note(doc.querySelector?.(nowPlayingPanel)?"panel":"unavailable");return;
      }
      if(!same(match,observed)){if(selected)clear();observed=match;candidateAt=now;}
      if(!selected){
        if(now-candidateAt<220){note("loading");return;}
        selected=match;lastNativeAt=now;note("loading");
      }
      if(resumed){
        lastNativeAt=now;fallbackAt=now;fallbackTick=now;
        if(fallbackURL){
          const id=revision,url=fallbackURL;
          Promise.resolve(direct.play()).catch(()=>{
            if(id===revision&&url===fallbackURL&&playing){mirror.hidden=true;clearDirect();note("stalled");}
          });
        }
      }
      if(playing){poll(now);schedule();}
      else {stop();if(fallbackURL)direct.pause();}
    }
    return {step,source:()=>selected?.surface,close(){closed=true;clear();}};
  }


  const ART_PROVIDER="https://artwork.m8tec.top";
  const artIdentity=x=>String(x||"").normalize("NFKC").trim().replace(/\s+/gu," ").toLowerCase();
  function strictM8tecMatch(data, artist, album) {
    if(!data||!artIdentity(album)||!artIdentity(artist)||
      artIdentity(data.album)!==artIdentity(album)||artIdentity(data.artist)!==artIdentity(artist))return "";
    return appleArtworkURL(data.url,"m3u8");
  }
  function appleArtworkURL(value,type,base) {
    if(typeof value!=="string"||value.length>512)return "";
    try{
      const u=new URL(value,base);
      if(u.origin!=="https://mvod.itunes.apple.com"||u.username||u.password||u.search||u.hash||
        !/^\/itunes-assets\/HLS(?:Music|Video)\d+\/[a-z0-9/._-]+$/i.test(u.pathname)||
        !u.pathname.toLowerCase().endsWith("."+type))return "";
      return u.href;
    }catch{return "";}
  }
  function artworkVariants(master,base,light=false,portrait=false) {
    if(typeof master!=="string"||master.length>65000||!master.startsWith("#EXTM3U")||
      /#EXT-X-(?:SESSION-)?KEY\b/i.test(master))return [];
    const lines=master.split(/\r?\n/).map(x=>x.trim()).filter(Boolean), accepted=[];
    for(let i=0;i<lines.length-1;i++){
      const line=lines[i];
      if(!line.startsWith("#EXT-X-STREAM-INF:")||!/\bCODECS="avc1\.[a-f0-9]+"/i.test(line))continue;
      const res=line.match(/\bRESOLUTION=(\d+)x(\d+)(?=,|$)/);
      const bw=Number(line.match(/(?:[:,])BANDWIDTH=(\d+)/)?.[1]||0);
      if(!res||!bw||bw>3_000_000)continue;
      const w=Number(res[1]),h=Number(res[2]);
      if(!w||!h||Math.max(w,h)>(light?486:768)||(portrait?h<=w:h!==w))continue;
      const url=appleArtworkURL(lines[i+1],"m3u8",base);
      if(url)accepted.push({url,size:w*h,bw});
    }
    accepted.sort((a,b)=>b.size-a.size||a.bw-b.bw);
    return [...new Set(accepted.map(x=>x.url))].slice(0,2);
  }
  function artworkVariant(master,base,light=false) {
    return artworkVariants(master,base,light)[0]||"";
  }
  function singlePublicArtworkMedia(media,base) {
    if(typeof media!=="string"||media.length>40000||!media.startsWith("#EXTM3U")||
      /#EXT-X-(?:(?:SESSION-)?KEY|DISCONTINUITY|GAP|PART)\b/i.test(media)||
      !/^#EXT-X-ENDLIST\s*$/m.test(media))return "";
    const lines=media.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    const map=lines.find(x=>x.startsWith("#EXT-X-MAP:"));
    const file=appleArtworkURL(map?.match(/(?:[: ,])URI="([^"]+)"/)?.[1],"mp4",base);
    const size=Number(map?.match(/\bBYTERANGE="(\d+)@0"/)?.[1]||0);
    if(!file||!size||size>100_000||lines.filter(x=>x.startsWith("#EXT-X-MAP:")).length!==1)return "";
    let end=size,total=0, count=0, range=null, time=null;
    for(const line of lines){
      if(line.startsWith("#EXTINF:")){
        if(time!==null||range)return "";
        time=Number(line.slice(8).split(",")[0]);if(!(time>0&&time<=12))return "";
      }else if(line.startsWith("#EXT-X-BYTERANGE:")){
        const m=line.match(/^#EXT-X-BYTERANGE:(\d+)@(\d+)$/);
        if(time===null||!m||range)return "";
        range=[Number(m[1]),Number(m[2])];
      }else if(!line.startsWith("#")){
        if(time===null||!range||!range[0]||range[1]!==end||appleArtworkURL(line,"mp4",base)!==file)return "";
        total+=time;end+=range[0];count++;
        if(count>40||total>45||end>12_000_000)return "";
        range=null;time=null;
      }
    }
    return count>0&&range===null&&time===null?file:"";
  }
  async function resolveM8tec(artist,album,light,signal,fetcher=fetch,appleAlbum="") {
    const address=new URL(appleAlbum?"/api/v1/artwork/url":"/api/v1/artwork/search",ART_PROVIDER);
    if(appleAlbum)address.searchParams.set("url",appleAlbum);
    else {address.searchParams.set("artist",artist);address.searchParams.set("album",album);}
    const get=url=>fetcher(url,{signal,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});
    const metadata=await get(address.href);
    if(metadata.status===404)return "";
    if(!metadata.ok)throw Error("Artwork lookup failed");
    const raw=await metadata.text();
    if(raw.length>16000)return "";
    const data=JSON.parse(raw);
    if(!artIdentity(artist)||!artIdentity(album)||artIdentity(data?.artist)!==artIdentity(artist)||
       artIdentity(data?.album)!==artIdentity(album))return "";
    const root=strictM8tecMatch(data,artist,album);
    const tall=appleArtworkURL(data?.url_tall,"m3u8");
    for(const [base,portrait] of [[root,false],[tall,true]]){
      if(!base)continue;
      const master=await get(base);
      if(!master.ok)continue;
      for(const variantURL of artworkVariants(await master.text(),base,light,portrait)){
        const variant=await get(variantURL);
        if(!variant.ok)continue;
        const file=singlePublicArtworkMedia(await variant.text(),variantURL);
        if(file)return file;
      }
    }
    return "";
  }
  function exactAppleAlbum(data,artist,album){
    if(!artIdentity(artist)||!artIdentity(album)||!Array.isArray(data?.results))return "";
    const urls=new Set();
    for(const row of data.results.slice(0,8)){
      if(artIdentity(row?.artistName)!==artIdentity(artist)||artIdentity(row?.collectionName)!==artIdentity(album))continue;
      try{
        const u=new URL(row.collectionViewUrl);
        if(u.origin!=="https://music.apple.com"||u.username||u.password||
           !/^\/[a-z]{2}\/album\/[^/]+\/\d{5,18}$/i.test(u.pathname)||
           u.pathname.split("/").pop()!==String(row.collectionId))continue;
        u.search="";u.hash="";urls.add(u.href);
      }catch{}
    }
    return urls.size===1?[...urls][0]:"";
  }
  function exactAppleArtwork(data,artist,album){
    if(!artIdentity(artist)||!artIdentity(album)||!Array.isArray(data?.results))return "";
    const urls=new Set();
    for(const row of data.results.slice(0,8)){
      if(artIdentity(row?.artistName)!==artIdentity(artist)||artIdentity(row?.collectionName)!==artIdentity(album))continue;
      try{
        const u=new URL(row.artworkUrl100);
        if(u.protocol!=="https:"||u.username||u.password||u.search||u.hash||
           !/^is\d+-ssl\.mzstatic\.com$/i.test(u.hostname)||
           !/\/100x100bb\.jpg$/i.test(u.pathname))continue;
        u.pathname=u.pathname.replace(/\/100x100bb\.jpg$/i,"/1400x1400bb.jpg");
        urls.add(u.href);
      }catch{}
    }
    return urls.size===1?[...urls][0]:"";
  }
  async function resolveSharpArtwork(artist,album,signal,fetcher=fetch,locale=globalThis.navigator?.language){
    let region="US";
    try{region=new Intl.Locale(locale||"en-US").region||"US";}catch{}
    const countries=/^[A-Z]{2}$/.test(region)&&region!=="US"?[region,"US"]:["US"];
    for(const country of countries){
      const search=new URL("https://itunes.apple.com/search");
      for(const [key,value] of [["term",artist+" "+album],["entity","album"],["limit","8"],["country",country]])search.searchParams.set(key,value);
      try{
        const timeout=AbortSignal.timeout(3500);
        const reqSignal=typeof AbortSignal.any==="function"&&signal?AbortSignal.any([signal,timeout]):(signal||timeout);
        const res=await fetcher(search.href,{signal:reqSignal,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});
        if(res.ok){const raw=await res.text();if(raw.length<=64000){const url=exactAppleArtwork(JSON.parse(raw),artist,album);if(url)return url;}}
      }catch{if(signal?.aborted)throw Error("Artwork lookup cancelled");}
    }
    return "";
  }
  async function resolveAppleMotion(artist,album,light,signal,fetcher=fetch,locale=globalThis.navigator?.language){
    let region="US";
    try{region=new Intl.Locale(locale||"en-US").region||"US";}catch{}
    const countries=/^[A-Z]{2}$/.test(region)&&region!=="US"?[region,"US"]:["US"];
    let exact="";
    for(const country of countries){
      const search=new URL("https://itunes.apple.com/search");
      for(const [key,value] of [["term",artist+" "+album],["entity","album"],["limit","8"],["country",country]])search.searchParams.set(key,value);
      try {
        const timeout=AbortSignal.timeout(countries.length>1?2300:4500);
        const reqSignal=typeof AbortSignal.any==="function"&&signal?AbortSignal.any([signal,timeout]):(signal||timeout);
        const res=await fetcher(search.href,{signal:reqSignal,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});
        if(res.ok){const raw=await res.text();if(raw.length<=64000)exact=exactAppleAlbum(JSON.parse(raw),artist,album);}
        if(exact)break;
      }catch{if(signal?.aborted)throw Error("Artwork lookup cancelled");}
    }
    const byURL=await resolveM8tec(artist,album,light,signal,fetcher,exact);
    return byURL||!exact?byURL:resolveM8tec(artist,album,light,signal,fetcher);
  }
  // Community animated-cover index (vivimusicanvas.mkmdevilmi.workers.dev/canvas.json,
  // snapshot 2027-01-01). The manifest sends no CORS header, so a fetch from
  // inside Spotify is blocked; this built-in copy is the fallback and a live
  // refresh is still attempted first. Only entries whose media resolved to a
  // playable MP4 are kept (164 of 187; the rest were .ts playlists or 404).
  const COMMUNITY_MANIFEST="https://vivimusicanvas.mkmdevilmi.workers.dev/canvas.json";
  const communityURLs=["https://vivimusicanvas.mkmdevilmi.workers.dev/Song/1.mp4","https://vivimusicanvas.mkmdevilmi.workers.dev/Song/2.mp4","https://mvod.itunes.apple.com/itunes-assets/HLSVideo221/v4/95/47/45/954745b6-2ecf-ac91-6951-9389625b1f11/P1171793677_Anull_video_gr240_sdr_768x768-.mp4","https://vivimusicanvas.mkmdevilmi.workers.dev/Song/4.mp4","https://vivimusicanvas.mkmdevilmi.workers.dev/Song/5.mp4","https://vivimusicanvas.mkmdevilmi.workers.dev/Song/6.mp4","https://vivimusicanvas.mkmdevilmi.workers.dev/Song/8.mp4","https://mvod.itunes.apple.com/itunes-assets/HLSMusic116/v4/22/a7/e2/22a7e226-8d1e-8c78-ed20-e29581efe949/P608766049_Anull_video_gr240_sdr_768x768-.mp4","https://mvod.itunes.apple.com/itunes-assets/HLSMusic112/v4/4f/5a/b2/4f5ab229-2e7e-dffb-c48c-62bae1aad0f2/P471842481_Anull_video_gr240_sdr_768x768-.mp4","https://mvod.itunes.apple.com/itunes-assets/HLSMusic116/v4/57/65/2c/57652ce6-f445-88d3-e6e2-3933f23abf2b/P379737941_Anull_video_gr240_sdr_768x768_-.mp4","https://mvod.itunes.apple.com/itunes-assets/HLSMusic126/v4/ce/8a/68/ce8a686a-5090-90b0-389a-8c5054a7530f/P361918106_Anull_video_gr240_sdr_768x768_-.mp4","https://vivimusicanvas.mkmdevilmi.workers.dev/Song/12palpal.mp4","https://vivimusicanvas.mkmdevilmi.workers.dev/Song/13-findingher.mp4","https://vivimusicanvas.mkmdevilmi.workers.dev/Song/14-themachine.mp4","https://mvod.itunes.apple.com/itunes-assets/HLSMusic116/v4/e3/f6/83/e3f68316-9288-4428-5776-82f6417b6b7b/P359503899_Anull_video_gr240_sdr_768x768-.mp4","https://vivimusicanvas.mkmdevilmi.workers.dev/Song/16.mp4","https://vivimusicanvas.mkmdevilmi.workers.dev/Song/17.mp4","https://vivimusicanvas.mkmdevilmi.workers.dev/Song/18.mp4","https://mvod.itunes.apple.com/itunes-assets/HLSVideo211/v4/74/fb/34/74fb34f6-c7c3-ebd1-0f1f-ea6287c512b1/P1016499756_Anull_video_gr240_sdr_768x768-.mp4","https://mvod.itunes.apple.com/itunes-assets/HLSMusic126/v4/71/98/05/719805fc-f8f4-c3b9-d141-8d454e84d204/P359476169_Anull_video_gr240_sdr_768x768-.mp4","https://mvod.itunes.apple.com/itunes-assets/HLSVideo221/v4/f4/63/36/f46336c9-9f68-c43c-f933-06484ec36bba/P844989838_Anull_video_gr240_sdr_768x768-.mp4","https://mvod.itunes.apple.com/itunes-assets/HLSMusic116/v4/43/c6/1a/43c61a0b-c3c5-8b0b-33c1-055a99db8171/P641359772_Anull_video_gr240_sdr_768x768-.mp4","https://mvod.itunes.apple.com/itunes-assets/HLSVideo221/v4/47/9b/5a/479b5a49-3db0-33d0-1fba-1cd42a6053c1/P1301456168_Anull_video_gr240_sdr_768x768-.mp4","https://mvod.itunes.apple.com/itunes-assets/HLSVideo221/v4/70/5a/4b/705a4bb0-125a-907b-49ec-c02bfdd5a7fc/P1064737007_Anull_video_gr240_sdr_768x768-.mp4"];
  const communityIndex=[["Dracula","Tame Impala","Deadbeat",0],["Flowers","Miley Cyrus","Endless Summer Vacation",1],["12 to 12","sombr","I Barely Know Her",2],["her","JVKE","her",3],["Olu","Sid Sriram, Sreehari K, & Shamzu Zayba","Maniyarayile Ashokan (Original Motion Picture Soundtrack)",4],["dont be afraid","Knxwledge","1988",5],["Good Goodbye","HWASA","Good Goodbye",6],["Annihilate","Metro Boomin","METRO BOOMIN PRESENTS SPIDER-MAN: ACROSS THE SPIDER-VERSE (SOUNDTRACK FROM AND INSPIRED BY THE MOTION PICTURE)",7],["Am I Dreaming","Metro Boomin","METRO BOOMIN PRESENTS SPIDER-MAN: ACROSS THE SPIDER-VERSE (SOUNDTRACK FROM AND INSPIRED BY THE MOTION PICTURE)",7],["All The Way Live","Metro Boomin","METRO BOOMIN PRESENTS SPIDER-MAN: ACROSS THE SPIDER-VERSE (SOUNDTRACK FROM AND INSPIRED BY THE MOTION PICTURE)",7],["Nas Morales","Metro Boomin","METRO BOOMIN PRESENTS SPIDER-MAN: ACROSS THE SPIDER-VERSE (SOUNDTRACK FROM AND INSPIRED BY THE MOTION PICTURE)",7],["Givin' Up (Not The One)","Don Toliver","METRO BOOMIN PRESENTS SPIDER-MAN: ACROSS THE SPIDER-VERSE (SOUNDTRACK FROM AND INSPIRED BY THE MOTION PICTURE)",7],["Nonviolent Communication","Metro Boomin","METRO BOOMIN PRESENTS SPIDER-MAN: ACROSS THE SPIDER-VERSE (SOUNDTRACK FROM AND INSPIRED BY THE MOTION PICTURE)",7],["Home","Metro Boomin","METRO BOOMIN PRESENTS SPIDER-MAN: ACROSS THE SPIDER-VERSE (SOUNDTRACK FROM AND INSPIRED BY THE MOTION PICTURE)",7],["Self Love","Metro Boomin","METRO BOOMIN PRESENTS SPIDER-MAN: ACROSS THE SPIDER-VERSE (SOUNDTRACK FROM AND INSPIRED BY THE MOTION PICTURE)",7],["Link Up","Metro Boomin","METRO BOOMIN PRESENTS SPIDER-MAN: ACROSS THE SPIDER-VERSE (SOUNDTRACK FROM AND INSPIRED BY THE MOTION PICTURE)",7],["Calling","Metro Boomin","METRO BOOMIN PRESENTS SPIDER-MAN: ACROSS THE SPIDER-VERSE (SOUNDTRACK FROM AND INSPIRED BY THE MOTION PICTURE)",7],["Dawn FM","The Weeknd","Dawn FM",8],["Gasoline","The Weeknd","Dawn FM",8],["How Do I Make You Love Me?","The Weeknd","Dawn FM",8],["Take My Breath","The Weeknd","Dawn FM",8],["Sacrifice","The Weeknd","Dawn FM",8],["A Tale By Quincy","The Weeknd","Dawn FM",8],["Out of Time","The Weeknd","Dawn FM",8],["Here We Go… Again","The Weeknd","Dawn FM",8],["Best Friends","The Weeknd","Dawn FM",8],["Is There Someone Else?","The Weeknd","Dawn FM",8],["Starry Eyes","The Weeknd","Dawn FM",8],["Every Angel is Terrifying","The Weeknd","Dawn FM",8],["Don't Break My Heart","The Weeknd","Dawn FM",8],["I Heard You're Married","The Weeknd","Dawn FM",8],["Less Than Zero","The Weeknd","Dawn FM",8],["Phantom Regret by Jim","The Weeknd","Dawn FM",8],["One More Year","Tame Impala","The Slow Rush",9],["Instant Destiny","Tame Impala","The Slow Rush",9],["Borderline","Tame Impala","The Slow Rush",9],["Posthumous Forgiveness","Tame Impala","The Slow Rush",9],["Breathe Deeper","Tame Impala","The Slow Rush",9],["Tomorrow's Dust","Tame Impala","The Slow Rush",9],["On Track","Tame Impala","The Slow Rush",9],["Lost In Yesterday","Tame Impala","The Slow Rush",9],["Is It True","Tame Impala","The Slow Rush",9],["It Might Be Time","Tame Impala","The Slow Rush",9],["Glimmer","Tame Impala","The Slow Rush",9],["One More Hour","Tame Impala","The Slow Rush",9],["One Right Now","Post Malone & The Weeknd","Twelve Carat Toothache",10],["Pal Pal","Afusic","Pal Pal",11],["Finding Her","Bharath","Finding Her",12],["The Machine","Reed Wonder","The Machine",13],["Pain","PinkPantheress","to hell with it",14],["I Must Apologise","PinkPantheress","to hell with it",14],["Last Valentines","PinkPantheress","to hell with it",14],["Passion","PinkPantheress","to hell with it",14],["Just for Me","PinkPantheress","to hell with it",14],["Noticed I Cried","PinkPantheress","to hell with it",14],["Reason","PinkPantheress","to hell with it",14],["All My Friends Know","PinkPantheress","to hell with it",14],["Nineteen","PinkPantheress","to hell with it",14],["Break It Off (Bonus)","PinkPantheress","to hell with it",14],["Starboy (feat. Daft Punk)","The Weeknd","Starboy",15],["Party Monster","The Weeknd","Starboy",15],["False Alarm","The Weeknd","Starboy",15],["Reminder","The Weeknd","Starboy",15],["Rockin'","The Weeknd","Starboy",15],["Secrets","The Weeknd","Starboy",15],["True Colors","The Weeknd","Starboy",15],["Stargirl Interlude (feat. Lana Del Rey)","The Weeknd","Starboy",15],["Sidewalks (feat. Kendrick Lamar)","The Weeknd","Starboy",15],["Six Feet Under","The Weeknd","Starboy",15],["Love To Lay","The Weeknd","Starboy",15],["A Lonely Night","The Weeknd","Starboy",15],["Attention","The Weeknd","Starboy",15],["Ordinary Life","The Weeknd","Starboy",15],["Nothing Without You","The Weeknd","Starboy",15],["All I Know (feat. Future)","The Weeknd","Starboy",15],["Die For You","The Weeknd","Starboy",15],["I Feel It Coming (feat. Daft Punk)","The Weeknd","Starboy",15],["7 rings","Ariana Grande","thank u, next",16],["Ae Dil Hai Mushkil Title Track","Pritam","Ae Dil Hai Mushkil (Original Motion Picture Soundtrack)",17],["Bulleya","Pritam","Ae Dil Hai Mushkil (Original Motion Picture Soundtrack)",17],["Channa Mereya","Pritam","Ae Dil Hai Mushkil (Original Motion Picture Soundtrack)",17],["The Breakup Song","Pritam","Ae Dil Hai Mushkil (Original Motion Picture Soundtrack)",17],["Cutiepie","Pritam","Ae Dil Hai Mushkil (Original Motion Picture Soundtrack)",17],["Alizeh","Pritam","Ae Dil Hai Mushkil (Original Motion Picture Soundtrack)",17],["Boom Boom Pow","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Rock That Body","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Meet Me Halfway","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Imma Be","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["I Gotta Feeling","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Alive","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Missing You","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Ring-A-Ling","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Party All The Time","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Out Of My Head","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Electric City","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Showdown","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Now Generation","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["One Tribe","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Rockin To The Beat","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Mare","The Black Eyed Peas","THE E.N.D. (THE ENERGY NEVER DIES)",18],["Alone Again","The Weeknd","After Hours",19],["Too Late","The Weeknd","After Hours",19],["Hardest To Love","The Weeknd","After Hours",19],["Scared To Live","The Weeknd","After Hours",19],["Snowchild","The Weeknd","After Hours",19],["Escape From LA","The Weeknd","After Hours",19],["Heartless","The Weeknd","After Hours",19],["Faith","The Weeknd","After Hours",19],["Blinding Lights","The Weeknd","After Hours",19],["In Your Eyes","The Weeknd","After Hours",19],["Save Your Tears","The Weeknd","After Hours",19],["Repeat After Me (Interlude)","The Weeknd","After Hours",19],["After Hours","The Weeknd","After Hours",19],["Until I Bleed Out","The Weeknd","After Hours",19],["Intro","Khalid","Free Spirit",20],["Bad Luck","Khalid","Free Spirit",20],["My Bad","Khalid","Free Spirit",20],["Better","Khalid","Suncity",20],["Talk (feat. Disclosure)","Khalid","Free Spirit",20],["Right Back","Khalid","Free Spirit",20],["Don't Pretend (feat. SAFE)","Khalid","Free Spirit",20],["Paradise","Khalid","Free Spirit",20],["Hundred","Khalid","Free Spirit",20],["Outta My Head (feat. John Mayer)","Khalid","Free Spirit",20],["Free Spirit","Khalid","Free Spirit",20],["Twenty One","Khalid","Free Spirit",20],["Bluffin'","Khalid","Free Spirit",20],["Self","Khalid","Free Spirit",20],["Alive","Khalid","Free Spirit",20],["Heaven","Khalid","Free Spirit",20],["Saturday Nights","Khalid","Suncity",20],["Another life (feat. Rema)","PinkPantheress","Heaven knows",21],["True romance","PinkPantheress","Heaven knows",21],["Mosquito","PinkPantheress","Heaven knows",21],["The aisle","PinkPantheress","Heaven knows",21],["Nice to meet you (feat. Central Cee)","PinkPantheress","Heaven knows",21],["Bury me (feat. Kelela)","PinkPantheress","Heaven knows",21],["Internet baby (interlude)","PinkPantheress","Heaven knows",21],["Ophelia","PinkPantheress","Heaven knows",21],["Feel complete","PinkPantheress","Heaven knows",21],["Blue","PinkPantheress","Heaven knows",21],["Feelings","PinkPantheress","Heaven knows",21],["Capable of love","PinkPantheress","Heaven knows",21],["Boy's a liar Pt. 2","PinkPantheress, Ice Spice","Heaven knows",21],["Girl Like Me (feat. Oklou)","PinkPantheress","Fancy Some More?",22],["Girl Like Me (feat. Kaytranada)","PinkPantheress","Fancy Some More?",22],["Tonight (feat. JADE)","PinkPantheress","Fancy Some More?",22],["Tonight (feat. Basement Jaxx)","PinkPantheress","Fancy Some More?",22],["Tonight (feat. Joe Goddard)","PinkPantheress","Fancy Some More?",22],["Stars (feat. Yves)","PinkPantheress","Fancy Some More?",22],["Stars (feat. DJ Caio Prince & Adame DJ)","PinkPantheress","Fancy Some More?",22],["Noises (feat. JT)","PinkPantheress","Fancy Some More?",22],["Noises (feat. Mochakk)","PinkPantheress","Fancy Some More?",22],["Nice to Know You (feat. Sugababes)","PinkPantheress","Fancy Some More?",22],["Nice to Know You (feat. Loukeman & Leod)","PinkPantheress","Fancy Some More?",22],["Nice to Know You (feat. Sega Bodega)","PinkPantheress","Fancy Some More?",22],["Stateside (feat. Kylie Minogue)","PinkPantheress","Fancy Some More?",22],["Stateside (feat. Bladee)","PinkPantheress","Fancy Some More?",22],["Stateside (feat. Zara Larsson)","PinkPantheress","Fancy Some More?",22],["Stateside (feat. Groove Armada)","PinkPantheress","Fancy Some More?",22],["Romeo (feat. Ravyn Lenae)","PinkPantheress","Fancy Some More?",22],["Romeo (feat. Rachel Chinouriri)","PinkPantheress","Fancy Some More?",22],["Romeo (feat. KILIMANJARO)","PinkPantheress","Fancy Some More?",22],["EYES ON US","Jon Keith","EYES ON US",23]];
  const normalizeArtName=value=>String(value||"").normalize("NFKC").toLowerCase()
    .replace(/\((?:feat\.?|featuring|with)[^)]*\)/g," ").replace(/\[[^\]]*\]/g," ")
    .replace(/[^\p{L}\p{N}]+/gu," ").trim().replace(/\s+/g," ");
  const splitArtArtists=value=>normalizeArtName(value).split(/\s*(?:,|&|\bfeat\.?\b|\bfeaturing\b|\bwith\b|\bx\b)\s*/).filter(Boolean);
  function communityMediaURL(value){
    const apple=appleArtworkURL(value,"mp4"); if(apple)return apple;
    try{
      const u=new URL(value);
      if(u.origin==="https://vivimusicanvas.mkmdevilmi.workers.dev"&&!u.username&&!u.password&&
        !u.search&&!u.hash&&/^\/Song\/[a-z0-9._-]+\.mp4$/i.test(u.pathname))return u.href;
    }catch{}
    return "";
  }
  function matchCommunityCover(entries,title,artist,album){
    const wantTitle=normalizeArtName(title),wantAlbum=normalizeArtName(album);
    const wantArtists=splitArtArtists(artist);
    if(!wantTitle||!wantArtists.length||!Array.isArray(entries))return "";
    let best="",bestScore=0;
    for(const entry of entries){
      const song=normalizeArtName(entry?.[0]),listed=normalizeArtName(entry?.[2]);
      const credited=splitArtArtists(entry?.[1]);
      if(!song||!credited.length)continue;
      // Album mismatch rejects, as in BitChord's CommunityCanvas: title and
      // artist containment alone settles on the wrong record too easily.
      if(listed&&wantAlbum&&listed!==wantAlbum)continue;
      let score=0;
      if(song===wantTitle)score+=4;
      else if(wantTitle.includes(song)||song.includes(wantTitle))score+=2;
      else if(!(listed&&wantAlbum&&listed===wantAlbum))continue;
      // Same album, different track: every clip on a release is the same
      // loop, so an exact artist+album hit still counts, below a title hit.
      const artistHits=wantArtists.filter(w=>credited.some(c=>c===w||c.includes(w)||w.includes(c))).length;
      if(!artistHits)continue;
      score+=artistHits*2;
      if(listed&&wantAlbum&&listed===wantAlbum)score+=3;
      const url=communityMediaURL(typeof entry[3]==="number"?communityURLs[entry[3]]:entry[3]);
      if(url&&score>bestScore){bestScore=score;best=url;}
    }
    return best;
  }
  let communityCache=null,communityCacheAt=0;
  async function resolveCommunity(title,artist,album,light,signal,fetcher=fetch){
    let entries=communityIndex;
    if(Date.now()-communityCacheAt>30*60000){
      communityCacheAt=Date.now();
      try{
        const timeout=AbortSignal.timeout(4000);
        const reqSignal=typeof AbortSignal.any==="function"&&signal?AbortSignal.any([signal,timeout]):timeout;
        const res=await fetcher(COMMUNITY_MANIFEST,{signal:reqSignal,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});
        if(res.ok){
          const raw=await res.text();
          if(raw.length<=200000){
            const items=JSON.parse(raw)?.items;
            if(Array.isArray(items)&&items.length)
              communityCache=items.slice(0,600).map(i=>[i?.song,i?.artist,i?.album,i?.url]);
          }
        }
      }catch{if(signal?.aborted)throw Error("Artwork lookup cancelled");}
    }
    if(communityCache)entries=communityCache;
    return matchCommunityCover(entries,title,artist,album)||
      (entries===communityIndex?"":matchCommunityCover(communityIndex,title,artist,album));
  }
  async function resolveNopxx(artist,album,light,signal,fetcher=fetch) {
    const address=new URL("http://127.0.0.1:47631/artwork");
    address.searchParams.set("artist",artist);address.searchParams.set("album",album);
    address.searchParams.set("light",light?"1":"0");
    const res=await fetcher(address.href,{signal,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});
    if(!res.ok)throw Error("NopXx helper unavailable");
    const raw=await res.text();
    const url=raw.length<=1024?appleArtworkURL(JSON.parse(raw).url,"mp4"):"";
    const resolution=url.match(/_(\d{3})x\1-\.mp4$/)?.[1];
    return (light?[360,408,456,486]:[360,408,456,486,768]).includes(Number(resolution))?url:"";
  }
  // Compatibility rendering is local. Fetch only pinned upstream runtime files
  // and a size-limited, tokenless Apple motion file already validated above.
  const compatRuntime={
    base:"https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.",
    js:"b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21",
    wasm:"9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7"
  };
  async function boundedArtworkDownload(url,limit,signal,hash){
    const res=await fetch(url,{signal,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});
    if(!res.ok||!res.body||Number(res.headers.get("content-length"))>limit)throw Error("Download unavailable");
    const r=res.body.getReader(), pieces=[];let size=0;
    try{
      for(;;){
        const {done,value}=await r.read();if(done)break;
        size+=value.byteLength;
        if(size>limit)throw Error("Download too large");
        pieces.push(value);
      }
    }catch(error){await r.cancel().catch(()=>{});throw error;}
    const bytes=new Uint8Array(size);
    let at=0;for(const piece of pieces){bytes.set(piece,at);at+=piece.byteLength;}
    if(hash){
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
        b=>b.toString(16).padStart(2,"0")).join("");
      if(digest!==hash)throw Error("Converter checksum mismatch");
    }
    return bytes;
  }
  let compatEngine=null;
  const compatCache=new Map();
  function compatibilityRuntime(){
    if(!compatEngine){
      const signal=AbortSignal.timeout(35000);
      compatEngine=Promise.all([
        boundedArtworkDownload(compatRuntime.base+"js",160000,signal,compatRuntime.js),
        boundedArtworkDownload(compatRuntime.base+"wasm",34000000,signal,compatRuntime.wasm)
      ]).catch(error=>{compatEngine=null;throw error;});
    }
    return compatEngine;
  }
  function compatWorkerMain(){
    self.onmessage=async({data})=>{
      try{
        importScripts(data.js);
        const m=await self.createFFmpegCore({
          mainScriptUrlOrBlob:data.js+"#"+btoa(JSON.stringify({wasmURL:data.wasm,workerURL:""}))
        });
        m.FS.writeFile("art.mp4",new Uint8Array(data.input));
        m.setTimeout(29000);
        m.exec("-nostdin","-threads","1","-i","art.mp4","-map","0:v:0","-an","-sn","-dn",
          "-t","24","-vf","scale=360:360:force_original_aspect_ratio=decrease:force_divisible_by=2","-fpsmax","30",
          "-c:v","libvpx","-threads","1","-deadline","realtime","-cpu-used","8",
          "-crf","15","-b:v","500k","-y","art.webm");
        if(m.ret!==0)throw Error("Cannot convert the album video");
        const bytes=m.FS.readFile("art.webm");
        if(bytes.byteLength<64||bytes.byteLength>6000000)throw Error("Invalid converted artwork");
        const output=bytes.slice().buffer;
        self.postMessage({output},[output]);
      }catch{self.postMessage({error:true});}
    };
  }
  async function compatibleAppleArtwork(url,signal){
    if(signal.aborted||!appleArtworkURL(url,"mp4")||!globalThis.crypto?.subtle||typeof Worker!=="function")throw Error("Compatible artwork unavailable");
    if(compatCache.has(url))return compatCache.get(url);
    const downloadSignal=typeof AbortSignal.any==="function"?AbortSignal.any([signal,AbortSignal.timeout(20000)]):signal;
    const [[js,wasm],input]=await Promise.all([compatibilityRuntime(),boundedArtworkDownload(url,12000000,downloadSignal)]);
    if(signal.aborted)throw Error("Artwork cancelled");
    const links=[URL.createObjectURL(new Blob(["("+compatWorkerMain.toString()+")()"],{type:"text/javascript"})),
      URL.createObjectURL(new Blob([js],{type:"text/javascript"})),URL.createObjectURL(new Blob([wasm],{type:"application/wasm"}))];
    let w;
    try{
      w=new Worker(links[0]);
      const converted=await new Promise((resolve,reject)=>{
        const abort=()=>done(Error("Artwork cancelled"));
        const timer=setTimeout(()=>done(Error("Converter timed out")),32000);
        function done(error,result){
          clearTimeout(timer);signal.removeEventListener("abort",abort);
          if(error)reject(error);else resolve(result);
        }
        signal.addEventListener("abort",abort,{once:true});
        w.onerror=()=>done(Error("Converter unavailable in this player"));
        w.onmessage=({data})=>{
          if(!(data.output instanceof ArrayBuffer))done(Error("Artwork conversion failed"));
          else done(null,new Blob([data.output],{type:"video/webm"}));
        };
        if(signal.aborted){abort();return;}
        w.postMessage({js:links[1],wasm:links[2],input:input.buffer},[input.buffer]);
      });
      if(signal.aborted)throw Error("Artwork cancelled");
      if(compatCache.size>=3)compatCache.delete(compatCache.keys().next().value);
      compatCache.set(url,converted);return converted;
    }finally{
      if(w)w.terminate();
      links.forEach(link=>URL.revokeObjectURL(link));
    }
  }

  function mountAlbumMotion(video,notify,convert=compatibleAppleArtwork,canConvert=()=>true){
    const resolvers={NopXx:(artist,album,light,signal)=>resolveNopxx(artist,album,light,signal),M8TEC:(artist,album,light,signal)=>resolveAppleMotion(artist,album,light,signal),Community:(artist,album,light,signal,title)=>resolveCommunity(title,artist,album,light,signal)};
    const timeouts={NopXx:10500,M8TEC:18000,Community:7000};
    let profile="",quality=false,scanned=new Set(),activeProvider="",chosenToken="";
    let sawFailure=false, nativeAppleURL="", blobURL="", triedCompat=false,deferredCompat="";
    const history=new Map();let epoch=0,source="",key="",sent="",attempt=null,timer=0;
    let due=0,lastState="",lastTime=NaN,lastAdvance=0, playing=false, closed=false;
    function note(state){
      const provider=activeProvider||"";
      const label=state+":"+provider;
      if(label!==lastState){lastState=label;notify(state,provider);}
    }
    function detach(){
      const attached=!!source;
      epoch++;source="";lastTime=NaN;video.hidden=true;
      if(attempt){attempt.abort();attempt=null;}
      clearTimeout(timer);
      if(attached){video.pause();video.removeAttribute("src");video.load();}
      if(blobURL){URL.revokeObjectURL(blobURL);blobURL="";}
    }
    function observe(){
      if(!source||!playing||video.readyState<2||video.error||video.mediaKeys)return;
      const t=video.currentTime;
      if(!Number.isFinite(t))return;
      if(Number.isFinite(lastTime)&&Math.abs(t-lastTime)>.008){lastAdvance=performance.now();video.hidden=false;note(blobURL?"compat-ready":"ready");}
      lastTime=t;
    }
    function failPlayback(){
      if(!source)return;
      if((activeProvider==="M8TEC"||activeProvider==="Community")&&nativeAppleURL&&!triedCompat){tryCompat(nativeAppleURL);return;}
      if(chosenToken)history.delete(chosenToken);
      sawFailure=true;detach();activeProvider="";note("waiting");
    }
    function tryCompat(url){
      detach();triedCompat=true;
      if(!compatCache.has(url)&&!canConvert()){deferredCompat=url;note("using-canvas");return;}
      deferredCompat="";
      const controller=new AbortController(),version=epoch;
      attempt=controller;note("converting");
      const timeout=setTimeout(()=>controller.abort(),68000);
      convert(url,controller.signal).then(blob=>{
        if(version!==epoch||closed)return;
        attempt=null;blobURL=URL.createObjectURL(blob);load(blobURL);
      }).catch(()=>{
        if(version!==epoch||closed)return;
        attempt=null;sawFailure=true;note("compat-error");
      }).finally(()=>clearTimeout(timeout));
    }
    function loadResolved(url){
      if(activeProvider==="M8TEC"||(activeProvider==="Community"&&appleArtworkURL(url,"mp4"))){
        nativeAppleURL=url;
        if(compatCache.has(url)||(typeof video.canPlayType==="function"&&video.canPlayType('video/mp4; codecs="avc1.64001f"')==="")){
          tryCompat(url);return;
        }
      }
      load(url);
    }
    function failed(){if(source&&video.error)failPlayback();}
    function play(){
      const version=epoch;
      Promise.resolve(video.play()).catch(()=>{
        if(version===epoch&&playing)failPlayback();
      });
    }
    function load(url){
      if(closed)return;
      source=url;lastAdvance=performance.now();video.muted=true;video.loop=true;video.src=url;note("loading");if(playing)play();
      clearTimeout(timer);
      const version=epoch;
      timer=setTimeout(()=>{
        if(version===epoch&&playing&&video.hidden)failPlayback();
      },4500);
    }
    video.addEventListener("timeupdate",observe);
    video.addEventListener("error",failed);
    function step(item,running,eligible,light,now,nopxx,m8,community){
      if(closed)return;
      const toggled=playing!==running;
      playing=running;
      const meta=item?.metadata||{};
      const album=String(meta.album_title||"").trim().slice(0,240);
      const artist=String(meta.album_artist_name||meta.artist_name||"").trim().slice(0,180);
      const title=String(meta.title||"").trim().slice(0,240);
      const next=spotifyTrackUri.test(item?.uri||"")&&artist&&album?artIdentity(artist)+"\n"+artIdentity(album):"";
      const options=eligible?[...(nopxx?["NopXx"]:[]),...(m8?["M8TEC"]:[]),...(community?["Community"]:[])]:[];
      const route=options.join(",");
      if(next!==key||route!==profile||(quality!==light&&!source&&!attempt)){
        detach();key=next;profile=route;quality=light;
        scanned.clear();sawFailure=false;activeProvider="";chosenToken="";nativeAppleURL="";triedCompat=false;deferredCompat="";due=0;
      }
      if(!route||!key){note("off");return;}
      if(!running){if(toggled&&source)video.pause();return;}
      if(source){if(toggled){lastAdvance=now;play();}else if(now-lastAdvance>5200)failPlayback();return;}
      if(attempt)return;
      if(deferredCompat){
        if(canConvert())tryCompat(deferredCompat);
        else note("using-canvas");
        return;
      }
      const provider=options.find(name=>!scanned.has(name));
      if(!provider){if(triedCompat&&sawFailure){note("compat-error");return;}activeProvider="";note(sawFailure?"error":"none");return;}
      if(!due){due=now+1250;note("waiting");return;}
      if(now<due)return;
      scanned.add(provider);
      activeProvider=provider;
      const token=JSON.stringify([provider,key,quality]);
      if(history.has(token)){
        const entry=history.get(token);
        if(Date.now()<entry.expires){
          if(entry.url){chosenToken=token;loadResolved(entry.url);}
          return;
        }
        history.delete(token);
      }
      const controller=new AbortController(),version=epoch;
      attempt=controller;note("search");
      timer=setTimeout(()=>controller.abort(),timeouts[provider]);
      resolvers[provider](artist,album,quality,controller.signal,title).then(url=>{
        if(version!==epoch||closed)return;
        attempt=null;clearTimeout(timer);
        if(history.size>=32)history.delete(history.keys().next().value);
        history.set(token,{url,expires:Date.now()+(url?30:5)*60000});
        if(url){chosenToken=token;loadResolved(url);}
      }).catch(()=>{
        if(version!==epoch||closed)return;
        attempt=null;clearTimeout(timer);sawFailure=true;
      });
    }
    return{step,close(){
      closed=true;detach();video.removeEventListener("timeupdate",observe);video.removeEventListener("error",failed);
    }};
  }

  const clipSizes={
    "720-vertical":[720,1280,12_000_000],"1080-vertical":[1080,1920,32_000_000],"2160-vertical":[2160,3840,52_000_000],
    "1080-desktop":[1920,1080,24_000_000],"2160-desktop":[3840,2160,52_000_000]
  };
  function clipFPS(fps){return fps===30||fps===60?fps:45;}
  function phoneClipSettings(quality,fps=30){
    return {quality:quality,fps:clipFPS(fps)};
  }
  function phoneClipArgs(input,seconds,fps,resizeTo){
    fps=fps===30||fps===60?fps:45;
    const fast=fps>=45;
    return ["-nostdin","-loglevel","verbose","-threads","1","-i",input,"-f","lavfi","-i","anullsrc=r=48000:cl=stereo",
      "-map","0:v:0","-map","1:a:0","-sn","-dn","-shortest","-t",seconds,
      "-vf","fps="+fps+(resizeTo?",scale="+resizeTo[0]+":"+resizeTo[1]+":flags=bicubic":"")+",format=yuv420p","-c:v","libx264","-threads","1","-preset","ultrafast","-crf","14","-x264-params","aq-mode=1:ref=1:subme=2:trellis=0",
      "-profile:v","high","-level:v",fast?"4.2":"4.1","-maxrate",fast?"28M":"20M","-bufsize","40M","-g",String(fps*2),
      "-bf","0","-flags","+cgop","-color_primaries","bt709","-color_trc","bt709","-colorspace","bt709",
      "-c:a","aac","-b:a","128k","-use_editlist","0","-movflags","+faststart","-y","clip.mp4"];
  }
  function phoneFramePacing(count,elapsedMs,largestGap,fps=60){
    const minimum=fps===45?44:54;
    return elapsedMs>0 && count/elapsedMs*1000>=minimum && largestGap<=100;
  }
  function safePhoneDelivery(quality){
    return {quality:quality.endsWith("vertical")?"1080-vertical":"1080-desktop",fps:30};
  }
  function phoneCaptureDelivery(quality,fps,count,elapsedMs,largestGap){
    if(fps===30)return {quality,fps};
    if(phoneFramePacing(count,elapsedMs,largestGap,fps))return {quality,fps};
    if(fps===45&&phoneFramePacing(count,elapsedMs,0,45))return {quality,fps,warning:true};
    return {...safePhoneDelivery(quality),fallback:true};
  }
  function phoneEncoderPacing(stats){
    return !!stats&&stats.out>0&&stats.duplicate<=Math.max(2,Math.floor(stats.out*.08));
  }
  function phoneClipWorker(){
    self.onmessage=async({data})=>{
      try{
        importScripts(data.js);
        const m=await self.createFFmpegCore({
          mainScriptUrlOrBlob:data.js+"#"+btoa(JSON.stringify({wasmURL:data.wasm,workerURL:""}))
        });
        m.FS.writeFile("capture",new Uint8Array(data.input));
        let stats=null;
        m.setLogger(({message})=>{
          const match=message.match(/(\d+) frames in, (\d+) frames out; (\d+) frames dropped, (\d+) frames duplicated/);
          if(match)stats={out:+match[2],duplicate:+match[4]};
        });
        m.setTimeout(300000);
        m.exec(...phoneClipArgs("capture",data.seconds,data.fps,data.resizeTo));
        if(m.ret!==0)throw Error("MP4 encoding failed");
        const uneven=data.fps>=45&&!phoneEncoderPacing(stats);
        if(data.fps===60&&uneven){self.postMessage({pacing:true});return;}
        const bytes=m.FS.readFile("clip.mp4");
        if(bytes.byteLength<64||bytes.byteLength>100*1024*1024||
          String.fromCharCode(...bytes.subarray(4,8))!=="ftyp")throw Error("Invalid MP4 output");
        const output=bytes.slice().buffer;
        self.postMessage({output,uneven},[output]);
      }catch{self.postMessage({error:true});}
    };
  }
  async function encodePhoneClip(blob,signal,duration,fps,resizeTo){
    if(signal.aborted)throw Error("Clip cancelled.");
    const [[js,wasm],input]=await Promise.all([compatibilityRuntime(),blob.arrayBuffer()]);
    if(signal.aborted)throw Error("Clip cancelled.");
    const code=phoneClipArgs.toString()+";"+phoneEncoderPacing.toString()+";("+phoneClipWorker.toString()+")()";
    const links=[URL.createObjectURL(new Blob([code],{type:"text/javascript"})),
      URL.createObjectURL(new Blob([js],{type:"text/javascript"})),URL.createObjectURL(new Blob([wasm],{type:"application/wasm"}))];
    let w;
    try{
      w=new Worker(links[0]);
      return await new Promise((resolve,reject)=>{
        const abort=()=>done(Error("Clip cancelled."));
        const timer=setTimeout(()=>done(Error("Phone MP4 encoding timed out. Try a shorter clip or 720p.")),310000);
        function done(error,saved){
          clearTimeout(timer);signal.removeEventListener("abort",abort);
          if(error)reject(error);else resolve(saved);
        }
        signal.addEventListener("abort",abort,{once:true});
        w.onerror=()=>done(Error("Phone MP4 encoder unavailable in this Spotify build."));
        w.onmessage=({data})=>{
          if(data.pacing)done(null,{pacing:true});
          else if(!(data.output instanceof ArrayBuffer))done(Error("Phone MP4 could not be encoded. Try 720p."));
          else done(null,{blob:new Blob([data.output],{type:"video/mp4"}),uneven:data.uneven===true});
        };
        if(signal.aborted){abort();return;}
        w.postMessage({js:links[1],wasm:links[2],input,seconds:(duration/1000).toFixed(3),fps,resizeTo},[input]);
      });
    }finally{
      w?.terminate();
      links.forEach(url=>URL.revokeObjectURL(url));
    }
  }
  function clipTime(text){
    const value=String(text||"").trim();
    const m=value.match(/^(?:(\d{1,3}):([0-5]\d)|(\d{1,5}))(?:\.(\d{1,3}))?$/);
    if(!m)return NaN;
    return (+m[1]*60||0)*1000+(+(m[2]??m[3]))*1000+Number((m[4]||"").padEnd(3,"0"));
  }
  function clipBounds(start,end,duration,quality){
    if(!clipSizes[quality])throw Error("Choose an export size.");
    if(!Number.isFinite(start)||!Number.isFinite(end)||!Number.isFinite(duration)||start<0||end>duration||end-start<1000)
      throw Error("Choose a valid start and end within this song (at least 1 second).");
    if(end-start>(quality.startsWith("2160")?20_000:45_000))throw Error("Maximum length: 20 seconds at 4K or 45 seconds at 1080p.");
    return [start,end];
  }
  function clipRegion(w,h,viewportWidth,viewportHeight,rect){
    if(!(w>0&&h>0&&viewportWidth>0&&viewportHeight>0))throw Error("Capture has no video.");
    if(Math.abs(w/h-viewportWidth/viewportHeight)/(w/h)>.04)
      throw Error("Capture size does not match fullscreen Spotify. Select its tab or window.");
    const fx=w/viewportWidth,fy=h/viewportHeight;
    const x=clamp(rect.left*fx,0,w),y=clamp(rect.top*fy,0,h);
    const cw=clamp(rect.width*fx,0,w-x),ch=clamp(rect.height*fy,0,h-y);
    if(!(cw>0&&ch>0))throw Error("The SpicyGlow view is outside the capture.");
    return [x,y,cw,ch];
  }
  function clipCleanRegion(region,w,h,minInset=2){
    // Leave an inset for fractional layout positions and video texture filtering.
    // Fill the integer destination without exposing any pixels outside the stage.
    const [x,y,cw,ch]=region;
    const inset=Math.min(minInset,cw/16,ch/16);
    const safeW=cw-2*inset,safeH=ch-2*inset,aspect=w/h;
    const sw=Math.min(safeW,safeH*aspect),sh=sw/aspect;
    return [x+(cw-sw)/2,y+(ch-sh)/2,sw,sh];
  }
  function clipCadenceInset(sourceWidth,sourceHeight,viewWidth,viewHeight){
    return Math.ceil(6*Math.max(sourceWidth/viewWidth,sourceHeight/viewHeight))+2;
  }
  // Keep a tiny capture-only surface active. It is outside the saved crop.
  function wakeCaptureFrames(node,signal){
    if(!node)return ()=>{};
    let raf=0,phase=0;
    node.hidden=false;
    const tick=()=>{
      if(signal.aborted)return;
      node.style.backgroundColor=(phase++%2)?"#171a29":"#62687c";
      raf=requestAnimationFrame(tick);
    };
    tick();
    return ()=>{cancelAnimationFrame(raf);node.hidden=true;};
  }
  function clipMimeOptions(format,Recorder){
    const webm=["video/webm;codecs=vp8","video/webm;codecs=vp9","video/webm"];
    const mp4=["video/mp4","video/mp4;codecs=avc1.420034"];
    const supported=format==="mp4"?mp4:format==="webm"?webm:[...webm,...mp4];
    return supported.filter(m=>{try{return Recorder.isTypeSupported(m);}catch{return false;}});
  }
  function clipSourceLabel(region,w,h){
    const rw=Math.round(region[2]),rh=Math.round(region[3]);
    return `Source crop: ${rw} × ${rh}. File: ${w} × ${h}.`+
      (rw<w*.98||rh<h*.98?" Upscaled to fit; cannot add detail.":"");
  }
  async function chooseClipCodec(mimes,w,h,fps,bitrate,cap=globalThis.navigator?.mediaCapabilities){
    const vp9="video/webm;codecs=vp9";
    if(!mimes.includes(vp9)||typeof cap?.encodingInfo!=="function")return mimes;
    let timer;
    try{
      const config={type:"record",video:{contentType:vp9,width:w,height:h,bitrate,framerate:fps}};
      const info=await Promise.race([cap.encodingInfo(config),new Promise(resolve=>{timer=setTimeout(resolve,300);})]);
      if(info?.supported&&info?.smooth&&info?.powerEfficient)return [vp9,...mimes.filter(m=>m!==vp9)];
    }catch{}finally{clearTimeout(timer);}
    return mimes;
  }
  function makeClipShare(getMedia,changed=()=>{}){
    let stream=null,pending=null,version=0;
    const stopTracks=s=>{for(const t of s?.getTracks?.()||[])t.stop();};
    const live=()=>stream?.getVideoTracks?.()[0]?.readyState==="live"?stream:null;
    const disconnect=()=>{
      version++;stopTracks(stream);stream=null;pending=null;
      changed("off");
    };
    function connect(){
      if(live())return Promise.resolve(stream);
      if(pending)return pending;
      const n=++version;changed("connecting");
      try{
        const req=getMedia({
          video:{displaySurface:"window",frameRate:{ideal:60,max:60},
            width:{ideal:Math.min(7680,Math.round((globalThis.screen?.width||1920)*(globalThis.devicePixelRatio||1)))},
            height:{ideal:Math.min(4320,Math.round((globalThis.screen?.height||1080)*(globalThis.devicePixelRatio||1)))}},
          audio:false,systemAudio:"exclude",selfBrowserSurface:"include",surfaceSwitching:"exclude",monitorTypeSurfaces:"exclude"
        });
        pending=Promise.resolve(req).then(chosen=>{
          if(n!==version){stopTracks(chosen);throw Error("Sharing cancelled.");}
          const track=chosen.getVideoTracks()[0],surface=track?.getSettings?.().displaySurface;
          if(!track||track.readyState!=="live"||!["window","browser"].includes(surface)){
            stopTracks(chosen);
            throw Error("Choose the Spotify window or tab, not the entire screen.");
          }
          // Audio is never requested and cannot be written to clips.
          for(const a of chosen.getAudioTracks?.()||[])a.stop();
          try{track.contentHint="detail";}catch{}
          stream=chosen;
          track.addEventListener("ended",()=>{if(stream===chosen)disconnect();},{once:true});
          changed("connected");return chosen;
        }).catch(error=>{if(n===version)changed("off");throw error;})
          .finally(()=>{if(n===version)pending=null;});
        return pending;
      }catch(error){if(n===version)changed("off");return Promise.reject(error);}
    }
    return {connect,disconnect,live};
  }

  function clipFolderPreference(){
    let db=null;
    function open(){
      if(!db)db=new Promise((resolve,reject)=>{
        const r=indexedDB.open("SpicyGlow-clip-preferences",1);
        r.onupgradeneeded=()=>r.result.createObjectStore("folders");
        r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
        r.onblocked=()=>reject(Error("Folder settings are unavailable"));
      }).catch(error=>{db=null;throw error;});
      return db;
    }
    async function change(mode,write){
      const d=await open();
      return new Promise((resolve,reject)=>{
        const tx=d.transaction("folders",mode),store=tx.objectStore("folders"),r=write(store);
        tx.oncomplete=()=>resolve(r.result);tx.onerror=tx.onabort=()=>reject(tx.error);
      });
    }
    return {
      get:()=>change("readonly",s=>s.get("destination")),
      set:handle=>change("readwrite",s=>handle?s.put(handle,"destination"):s.delete("destination"))
    };
  }

  function makePhoneClipRecovery(){
    let pending=null;
    return {
      keep:record=>{pending=record;},
      clear:()=>{pending=null;},
      get available(){return pending!==null;},
      async convert(encode){
        const record=pending;
        if(!record)return null;
        const result=await encode(record);
        if(pending!==record)return null;
        pending=null;
        return result;
      }
    };
  }

  function makeClipRecorder({stage,host,marker,cadenceMarker,share,windowID,currentTrack,progress,playing,seek,toggle,enter,leave,status,onDone,showRetry}){
    let controller=null,busy=false,disposed=false;
    const recovery=makePhoneClipRecovery();
    async function finishPhoneClip(signal){
      showRetry(false);
      try{
        const result=await recovery.convert(async ({blob,start,end,quality,delivery:requested,requestedFps,sourceRegion,detail,title})=>{
          let delivery=requested;
          status("Making a phone-friendly MP4 on this PC… First use downloads the encoder.");
          const encode=target=>encodePhoneClip(blob,signal,end-start,target.fps,
            target.quality===quality?undefined:clipSizes[target.quality].slice(0,2));
          let encoded=await encode(delivery);
          if(encoded.pacing){
            delivery={...safePhoneDelivery(quality),fallback:true};
            status("Converting the same recording to 1080p / 30 FPS…");
            encoded=await encode(delivery);
          }
          if(signal.aborted)throw Error("MP4 conversion cancelled.");
          if(!encoded.blob?.size)throw Error("Phone MP4 could not be encoded.");
          detail+=" Phone MP4 · H.264 · "+delivery.fps+" FPS.";
          if(delivery.fallback)detail+=" Exported at 1080p / 30 FPS because the window did not sustain "+requestedFps+" FPS.";
          if(delivery.warning||encoded.uneven)detail+=" Frame timing was uneven; there may be brief stutter.";
          return [encoded.blob,start,end,delivery.quality,delivery.fps,clipSourceLabel(sourceRegion,...clipSizes[delivery.quality].slice(0,2))+detail,title];
        });
        if(result&&!disposed)await onDone(...result);
      }catch(error){
        if(disposed)return;
        if(recovery.available){
          showRetry(true);
          status((error?.message||"Phone MP4 conversion failed.")+" Recording kept for this session. Click Retry MP4; no need to record again.");
        }else status("MP4 encoded, but saving could not finish. No save was confirmed.");
      }
    }
    async function retry(){
      if(busy||disposed||!recovery.available)return;
      busy=true;
      controller=new AbortController();
      try{await finishPhoneClip(controller.signal);}
      finally{busy=false;controller=null;}
    }
    // An obscured window can stop producing frames, and play() may stay
    // pending indefinitely if the shared surface disappears.
    function captureWait(signal,start,message){
      return new Promise((resolve,reject)=>{
        let frame,timer,settled=false;
        const finish=error=>{
          if(settled)return;
          settled=true;
          clearTimeout(timer);
          if(frame!=null)cancelAnimationFrame(frame);
          signal.removeEventListener("abort",abort);
          if(error)reject(error);else resolve();
        };
        const abort=()=>finish(Error("Clip cancelled."));
        if(signal.aborted)return abort();
        signal.addEventListener("abort",abort,{once:true});
        timer=setTimeout(()=>finish(Error(message)),5000);
        if(start)Promise.resolve().then(()=>{if(!settled)return start();}).then(()=>finish(),error=>finish(error||Error(message)));
        else frame=requestAnimationFrame(()=>finish());
      });
    }
    const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    async function waitFor(check,ms,signal,message){
      const until=performance.now()+ms;
      while(!signal.aborted&&performance.now()<until){
        if(check())return;
        await sleep(35);
      }
      if(signal.aborted)throw Error("Clip cancelled.");
      throw Error(message);
    }
    async function save({start,end,quality,fps,format,title}){
      if(busy||disposed)return;
      const input=share.live();
      if(!input){status("Connect Spotify window first. Sharing permission is reused for this session.");return;}
      if(typeof MediaRecorder!=="function"||typeof HTMLCanvasElement.prototype.captureStream!=="function"){
        status("This Spotify build cannot record Clip Export. No file was saved.");return;
      }
      if(document.fullscreenElement!==host){status("Sharing is ready. Press F for fullscreen, reopen Settings, then Start recording.");return;}
      const phone=format==="phone";
      if(phone)({quality,fps}=phoneClipSettings(quality,fps));
      let freshFrames=phone&&fps>=45;
      const requestedFps=fps;
      const mimes=clipMimeOptions(phone?"auto":format,MediaRecorder);
      if(!mimes.length){status("That recording format is not supported here. Try Auto or WebM.");return;}
      const trackID=windowID();
      if(!trackID){status("Play a Spotify song first.");return;}
      recovery.clear();showRetry(false);
      busy=true;
      const  cancel=new AbortController(),signal=cancel.signal;
      controller=cancel;
      let output,video,canvas,rec,raf=0,videoCb=null,started=false,first,sourceLost=null,stopCadence=()=>{},captureTrack,oldHint;
      let wasPlaying=false,initialPosition=0,preview=false,captured=null,detail="",sourceRegion,delivery={quality,fps};
      const original=()=>currentTrack()===trackID;
      const check=()=>{
        if(signal.aborted)throw Error("Clip cancelled.");
        if(!original())throw Error("Track changed before the clip could finish.");
        if(document.fullscreenElement!==host)throw Error("Fullscreen was closed. No clip was saved.");
        if(input?.getVideoTracks?.()[0]?.readyState==="ended")throw Error("Window sharing stopped. No clip was saved.");
      };
      try{
        status("Preparing capture from the connected Spotify window…");
        check();
        first=input.getVideoTracks()[0];
        if(freshFrames){captureTrack=first;oldHint=first.contentHint;try{first.contentHint="motion";}catch{}}
        sourceLost=()=>cancel.abort();
        first.addEventListener("ended",sourceLost,{once:true});
        video=document.createElement("video");
        if(freshFrames&&typeof video.requestVideoFrameCallback!=="function"){
          freshFrames=false;delivery={...safePhoneDelivery(quality),fallback:true};fps=30;
        }
        video.muted=true;video.playsInline=true;video.srcObject=new MediaStream([first]);
        await captureWait(signal,()=>video.play(),"The shared video did not start.");
        await waitFor(()=>video.videoWidth>0,3000,signal,"The shared window did not provide video.");
        check();
        initialPosition=progress();wasPlaying=playing();preview=true;enter(quality.endsWith("vertical"));
        // Verify the chosen surface contains this exact SpicyGlow view before
        // starting the encoder. Only read three pixels, locally, with consent.
        const palette=["#ff1a54","#20f263","#3158ff","#ffdf22","#ed39ec","#05ecf4"];
        const idx=crypto.getRandomValues(new Uint8Array(1))[0]%palette.length;
        const colors=[palette[idx],palette[(idx+2)%palette.length],palette[(idx+4)%palette.length]];
        marker.dataset.clipColors=colors.join(",");
        marker.style.background="linear-gradient(to right,"+colors[0]+" 0% 33.3%,"+colors[1]+" 33.3% 66.6%,"+colors[2]+" 66.6% 100%)";
        marker.hidden=false;
        const probe=document.createElement("canvas");probe.width=3;probe.height=1;
        const p=probe.getContext("2d",{willReadFrequently:true});
        if(!p)throw Error("Cannot verify the shared Spotify window.");
        const checkMarker=()=>{
          const box=marker.getBoundingClientRect();
          const origin=clipRegion(video.videoWidth,video.videoHeight,innerWidth,innerHeight,box);
          for(let i=0;i<3;i++)p.drawImage(video,Math.floor(origin[0]+origin[2]*(i+.5)/3),
            Math.floor(origin[1]+origin[3]/2),1,1,i,0,1,1);
          const pixels=p.getImageData(0,0,3,1).data;
          return colors.every((hex,i)=>[1,3,5].every((at,j)=>Math.abs(parseInt(hex.slice(at,at+2),16)-pixels[i*4+j])<52));
        };
        await waitFor(checkMarker,2000,signal,"The shared surface does not match this SpicyGlow view. Choose the Spotify window.");
        marker.hidden=true;
        if(freshFrames)stopCadence=wakeCaptureFrames(cadenceMarker,signal);
        // Capture pipelines can have a queued frame; allow it to refresh before recording.
        await sleep(200);check();
        if(playing())await toggle();
        check();seek(start);
        await waitFor(()=>original()&&!playing()&&Math.abs(progress()-start)<160,4500,signal,"Spotify did not seek to the start time.");
        for(let i=0;i<2;i++)await captureWait(signal,null,"The shared window stopped updating.");
        check();
        const rect=stage.getBoundingClientRect();
        const origin=clipRegion(video.videoWidth,video.videoHeight,innerWidth,innerHeight,rect);
        const sourceWidth=video.videoWidth,sourceHeight=video.videoHeight;
        const [w,h,videoBitsPerSecond]=clipSizes[quality];
        canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
        const clean=sourceRegion=clipCleanRegion(origin,w,h,freshFrames?clipCadenceInset(sourceWidth,sourceHeight,innerWidth,innerHeight):2);
        const ctx=canvas.getContext("2d",{alpha:false});
        if(!ctx)throw Error("The export canvas is unavailable.");
        ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";
        const fill=()=>ctx.drawImage(video,...clean,0,0,w,h);
        fill();
        output=canvas.captureStream(0);
        let explicit=output.getVideoTracks()[0];
        if(freshFrames&&typeof explicit?.requestFrame!=="function"){
          freshFrames=false;delivery={...safePhoneDelivery(quality),fallback:true};fps=30;
        }
        if(typeof explicit?.requestFrame!=="function"){
          explicit?.stop();output=canvas.captureStream(fps);explicit=null;
        }
        try{output.getVideoTracks()[0].contentHint=freshFrames?"motion":"detail";}catch{}
        const ranked=freshFrames?mimes:await chooseClipCodec(mimes,w,h,fps,videoBitsPerSecond);
        check();
        for(const mimeType of ranked){
          try{rec=new MediaRecorder(output,{mimeType,videoBitsPerSecond});break;}catch{}
        }
        if(!rec)throw Error("The encoder cannot start. Try 1080p or WebM.");
        const chunks=[];
        let bytes=0, ownProblem="", finished=false, presented=0;
        const result=new Promise((resolve,reject)=>{
          rec.ondataavailable=e=>{
            if(e.data.size){
              bytes+=e.data.size;
              if(bytes>170*1024*1024){ownProblem="Clip exceeds the local memory limit. Choose a shorter range.";cancel.abort();}
              else chunks.push(e.data);
            }
          };
          rec.onerror=()=>{ownProblem="The device encoder could not finish.";cancel.abort();reject(Error(ownProblem));};
          rec.onstop=()=>{finished=true;resolve(new Blob(chunks,{type:rec.mimeType||"video/webm"}));};
        });
        result.catch(()=>{}); // An encoder error can arrive before playback has reached its end.
        const startWall=performance.now();
        let nextFrameAt=startWall;
        const pump=(now)=>{
          if(signal.aborted||finished)return;
          if(video.videoWidth!==sourceWidth||video.videoHeight!==sourceHeight){ownProblem="Capture size changed.";cancel.abort();return;}
          if(now>=nextFrameAt-1){
            fill();explicit?.requestFrame();presented++;nextFrameAt+=1000/fps;
            if(now>nextFrameAt+1000/fps)nextFrameAt=now+1000/fps;
          }
          raf=requestAnimationFrame(pump);
        };
        let lastFresh=0,maxFreshGap=0,lastMedia=-Infinity;
        const pumpFresh=(now,metadata)=>{
          if(signal.aborted||finished)return;
          if(video.videoWidth!==sourceWidth||video.videoHeight!==sourceHeight){ownProblem="Capture size changed.";cancel.abort();return;}
          if(Number.isFinite(metadata.mediaTime)&&metadata.mediaTime>lastMedia){
            if(lastFresh)maxFreshGap=Math.max(maxFreshGap,now-lastFresh);
            lastFresh=now;lastMedia=metadata.mediaTime;
            fill();explicit.requestFrame();presented++;
          }
          videoCb=video.requestVideoFrameCallback(pumpFresh);
        };
        rec.start(200);
        if(freshFrames)videoCb=video.requestVideoFrameCallback(pumpFresh);else pump(startWall);
        started=true;
        if(!playing())await toggle();
        let reached=false,lastPos=start,lastCheck=performance.now();
        const deadline=startWall+(end-start)+5000;
        while(performance.now()<deadline&&!signal.aborted){
          check();
          const p=progress(),now=performance.now();
          if(p-lastPos>(now-lastCheck)+1050||p<lastPos-900)throw Error("Playback jumped during capture. No clip was saved.");
          lastPos=p;lastCheck=now;
          if(p>=end-18){reached=true;break;}
          if(performance.now()>startWall+1700&&(!playing()||Math.abs(progress()-start)<150))throw Error("Playback stalled during the clip.");
          await sleep(17);
        }
        if(ownProblem)throw Error(ownProblem);
        check();
        if(!reached)throw Error("Spotify did not reach the end time.");
        const captureElapsed=performance.now()-startWall;
        const verifiedFps=Math.round(presented/Math.max(.001,captureElapsed/1000));
        if(freshFrames)delivery=phoneCaptureDelivery(quality,fps,presented,captureElapsed,maxFreshGap);
        if(rec.state!=="inactive")rec.stop();
        let timeout;
        const file=await Promise.race([result,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error("The encoder did not finish saving.")),6000);})]).finally(()=>clearTimeout(timeout));
        if(!file.size)throw Error(format==="mp4"?"This player did not produce MP4 data. Use Auto or WebM.":"No video data was recorded. Try 30 FPS or 1080p.");
        const deliveredFps=presented/Math.max(.001,(performance.now()-startWall)/1000);
        if(deliveredFps<12)throw Error("Capture frame rate was too low. Try a smaller size or a lower frame rate.");
        captured=file;detail=freshFrames?" Capture: ~"+verifiedFps+" fresh frames/sec.":"";
      }catch(err){
        status(err?.name==="NotAllowedError"?"Window sharing was cancelled or unavailable in this Spotify build.":err?.message||"Clip export failed.");
      }finally{
        stopCadence();
        if(captureTrack&&oldHint!==undefined)try{captureTrack.contentHint=oldHint;}catch{}
        if(raf)cancelAnimationFrame(raf);
        if(videoCb!==null)video.cancelVideoFrameCallback?.(videoCb);

        if(rec&&rec.state!=="inactive")try{rec.stop();}catch{}
        if(sourceLost)first.removeEventListener("ended",sourceLost);
        for(const track of output?.getTracks?.()||[])track.stop();
        if(video){video.pause();video.srcObject=null;}
        if(canvas){canvas.width=1;canvas.height=1;}
        marker.hidden=true;
        if(preview){
          if(original()){
            try{
              if(playing()!==wasPlaying)await toggle();
              if(original()&&(started||Math.abs(progress()-initialPosition)>160))seek(initialPosition);
            }catch{}
          }
          leave();
        }
      }
      try{
        if(!captured||disposed)return;
        if(signal.aborted)throw Error("Clip cancelled.");
        if(phone){
          recovery.keep({blob:captured,start,end,quality,delivery,requestedFps,sourceRegion,detail,title});
          await finishPhoneClip(signal);
        }else{
          detail=clipSourceLabel(sourceRegion,...clipSizes[delivery.quality].slice(0,2))+detail;
          await onDone(captured,start,end,delivery.quality,delivery.fps,detail,title);
        }
      }catch(err){
        if(!disposed)status((err?.message||"Clip export failed.")+" No file was saved.");
      }finally{busy=false;controller=null;}
    }
    return {save,retry,abort:()=>controller?.abort(),dispose:()=>{disposed=true;recovery.clear();controller?.abort();},get busy(){return busy;}};
  }

  const localArtworkMax=16*1024*1024;
  function localAlbumKey(item){
    if(!spotifyTrackUri.test(item?.uri||""))return "";
    const m=item.metadata||{}, id=[m.album_uri,item.album?.uri].find(x=>/^spotify:album:[A-Za-z0-9]{22}$/.test(x||""));
    const artist=artIdentity(m.album_artist_name||m.artist_name),album=artIdentity(m.album_title);
    return id||(artist&&album?JSON.stringify([artist,album]):"");
  }
  async function validLocalArtwork(file){
    if(!file||file.size<16||file.size>localArtworkMax||!/\.mp4$/i.test(file.name||""))return false;
    const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());
    return bytes[4]===102&&bytes[5]===116&&bytes[6]===121&&bytes[7]===112;
  }
  function localArtworkStore(){
    let pending;
    function open(){
      if(!pending)pending=new Promise((resolve,reject)=>{
        const req=indexedDB.open("SpicyGlow-local-art",1);
        req.onupgradeneeded=()=>req.result.createObjectStore("albums");
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
        req.onblocked=()=>reject(Error("Storage blocked"));
      }).catch(error=>{pending=null;throw error;});
      return pending;
    }
    async function transact(mode,work){
      const db=await open();
      return new Promise((resolve,reject)=>{
        const tx=db.transaction("albums",mode);
        const req=work(tx.objectStore("albums"));
        tx.oncomplete=()=>resolve(req.result);tx.onabort=tx.onerror=()=>reject(tx.error||Error("Storage unavailable"));
      });
    }
    return {
      get:key=>transact("readonly",s=>s.get(key)),
      remove:key=>transact("readwrite",s=>s.delete(key)),
      set:async(key,file)=>{
        // Keep at most eight files without silently evicting a saved cover.
        const db=await open();
        return new Promise((resolve,reject)=>{
          const tx=db.transaction("albums","readwrite"), s=tx.objectStore("albums");
          const existing=s.getKey(key);
          existing.onsuccess=()=>{
            if(existing.result!==undefined){s.put(file,key);return;}
            const count=s.count();
            count.onsuccess=()=>{if(count.result<8)s.put(file,key);else {reject(Error("Eight covers saved. Remove one first."));tx.abort();}};
          };
          tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error||Error("Could not save this cover"));
        });
      }
    };
  }

  function mountLocalArtwork(video,notify,wake,storage=localArtworkStore(),urls=URL){
    let key="", blob=null, url="", ready=false, state="", closed=false, on=false, running=false, last=NaN, gen=0, playbackTimer=0;
    function say(next){if(state!==next){state=next;notify(next,ready);}}
    function detach(){
      clearTimeout(playbackTimer);ready=false;video.hidden=true;last=NaN;
      if(url){video.pause();video.removeAttribute("src");video.load();urls.revokeObjectURL(url);url="";}
    }
    function bad(){
      if(!url)return;
      detach();blob=null;say("error");wake();
    }
    function observe(){
      if(!url||!on||!running||video.readyState<2||video.error||video.mediaKeys)return;
      const t=video.currentTime;
      if(!Number.isFinite(t))return;
      if(!ready&&Number.isFinite(last)&&Math.abs(t-last)>.008){
        ready=true;clearTimeout(playbackTimer);video.hidden=false;say("ready");wake();
      }
      last=t;
    }
    async function read(next){
      detach();key=next;blob=null;
      const version=++gen;
      if(!key){say("off");return;}
      say("checking");
      try{
        const value=await storage.get(key);
        if(closed||gen!==version)return;
        blob=value||null;say(blob?"saved":"none");wake();
      }catch{if(!closed&&gen===version){say("storage");wake();}}
    }
    video.addEventListener("timeupdate",observe);
    video.addEventListener("error",bad);
    return {
      step(next,enabled,playing){
        if(closed)return false;
        if(key!==next)read(next);
        const started=!running&&playing;
        running=playing;on=enabled;
        if(!enabled){if(url){detach();say("saved");}return false;}
        if(!blob)return false;
        if(!playing){if(url&&!video.paused)video.pause();clearTimeout(playbackTimer);return ready;}
        if(!url||started){
          if(!url){url=urls.createObjectURL(blob);video.muted=true;video.loop=true;video.src=url;say("loading");}
          const source=url;
          Promise.resolve(video.play()).catch(()=>{if(url===source&&running)bad();});
          if(!ready){
            clearTimeout(playbackTimer);
            playbackTimer=setTimeout(()=>{if(url===source&&running&&!ready)bad();},5000);
          }
        }
        return ready;
      },
      async save(target,file){
        if(!target||!await validLocalArtwork(file))throw Error("Choose a compatible MP4 (up to 16 MB).");
        await storage.set(target,file);if(!closed&&target===key)await read(key);
      },
      async remove(target){if(target){await storage.remove(target);if(!closed&&key===target)await read(key);}},
      close(){closed=true;gen++;detach();video.removeEventListener("timeupdate",observe);video.removeEventListener("error",bad);}
    };
  }

  // Keep the compositor work to the four edge strips. The interior stays transparent;
  // phase, asymmetric bloom and angular perimeter geometry match the old conic sweep.
  function v11EdgeRails(w,h) {
    const e=Math.min(86,Math.floor(Math.min(w,h)/2));
    return [[0,0,w,e],[0,h-e,w,e],[0,e,e,h-2*e],[w-e,e,e,h-2*e]];
  }
  function v11RailVertices(w,h) {
    const vertices=[];
    for(const [x,y,dx,dy] of v11EdgeRails(w,h)) {
      const l=2*x/w-1, r=2*(x+dx)/w-1, t=1-2*y/h, b=1-2*(y+dy)/h;
      vertices.push(l,t,l,b,r,t,r,t,l,b,r,b);
    }
    return new Float32Array(vertices);
  }
  function makeV11GL(canvas) {
    let gl, program, vertices, vs, fs;
    const dispose=()=>{
      if(!gl)return;
      if(vertices)gl.deleteBuffer(vertices);
      if(program)gl.deleteProgram(program);
      if(vs)gl.deleteShader(vs);
      if(fs)gl.deleteShader(fs);
      // The canvas is private to this mount. Release its drawing buffer
      // immediately instead of waiting for Chromium to evict old contexts.
      try{gl.getExtension?.("WEBGL_lose_context")?.loseContext();}catch{}
      gl=null;
    };
    try {
      gl=canvas.getContext("webgl",{alpha:true,antialias:false,depth:false,stencil:false,
        premultipliedAlpha:true,preserveDrawingBuffer:false,failIfMajorPerformanceCaveat:true});
      if(!gl)return null;
      const compile=(kind,source)=>{
        const shader=gl.createShader(kind);
        if(!shader)throw Error("No shader available");
        gl.shaderSource(shader,source);gl.compileShader(shader);
        if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){gl.deleteShader(shader);throw Error("Canvas shader unavailable");}
        return shader;
      };
      vs=compile(gl.VERTEX_SHADER,"attribute vec2 point; varying vec2 xy; void main(){ xy=(point*vec2(1.,-1.)+1.)*.5; gl_Position=vec4(point,0.,1.); }");
      fs=compile(gl.FRAGMENT_SHADER,[
        "precision highp float; varying vec2 xy; uniform vec2 size; uniform float phase; uniform float gain; uniform vec3 colour;",
        "void main(){ vec2 p=xy*size; vec2 halfSize=size*.5; vec2 direction=p-halfSize;",
        "vec2 ratio=halfSize/max(vec2(.00001),abs(direction)); vec2 edge=halfSize+direction*min(ratio.x,ratio.y);",
        "float perimeterDistance=ratio.x<=ratio.y ? (direction.x>=0. ? size.x+edge.y : 2.*size.x+2.*size.y-edge.y) : (direction.y>=0. ? 2.*size.x+size.y-edge.x : edge.x);",
        "float d=fract(1.-perimeterDistance/(2.*(size.x+size.y))-phase+.5)-.5; float s=d/(d<0.?.169:.088);",
        "float intensity=exp(-.5*s*s)*smoothstep(0.,.115,.5-abs(d));",
        "float edgePx=min(min(p.x,size.x-p.x),min(p.y,size.y-p.y));",
        "float core=(1.-smoothstep(.5,5.5,edgePx))*intensity*.36;",
        "float feather=edgePx<10. ? mix(1.,.72,edgePx/10.) : edgePx<29. ? mix(.72,.22,(edgePx-10.)/19.) : edgePx<51. ? mix(.22,.035,(edgePx-29.)/22.) : mix(.035,0.,clamp((edgePx-51.)/34.,0.,1.)); feather=mix(feather*.24,1.,1.-smoothstep(1.,3.+7.*intensity,edgePx)); float a=clamp(gain*intensity,0.,.97)*feather; gl_FragColor=vec4(mix(colour,vec3(1.),core)*a,a); }"
      ].join("\n"));
      program=gl.createProgram(); if(!program)throw Error("No program available");
      gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error("Canvas shader link failed");
      vertices=gl.createBuffer();if(!vertices)throw Error("No buffer available");
      gl.useProgram(program);gl.bindBuffer(gl.ARRAY_BUFFER,vertices);
      const a=gl.getAttribLocation(program,"point");
      if(a<0)throw Error("Canvas geometry unavailable");
      gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
      const u=n=>gl.getUniformLocation(program,n), size=u("size"),phase=u("phase"),gain=u("gain"),colour=u("colour");
      return {
        resize(w,h,dpr) {
          canvas.width=Math.max(1,Math.round(w*dpr));canvas.height=Math.max(1,Math.round(h*dpr));
          gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);
          gl.bufferData(gl.ARRAY_BUFFER,v11RailVertices(w,h),gl.STATIC_DRAW);gl.uniform2f(size,w,h);
        },
        paint(x,power,r,g,b) {
          gl.uniform1f(phase,x);gl.uniform1f(gain,power);gl.uniform3f(colour,r,g,b);
          gl.drawArrays(gl.TRIANGLES,0,24);
        },
        close:dispose
      };
    } catch {dispose();return null;}
  }

  // Host APIs can report coarse ticks, unchanged positions and occasionally a
  // delayed pause. Interpolate locally, correcting gently unless the playhead
  // actually jumps, so the bezel doesn't snap at 120 Hz between reports.
  function makeMotionPlayhead() {
    let anchor=0, at=NaN, running=false, correction=0, shown=0;
    const estimate=now=>anchor+(running?Math.max(0,now-at)*(1+correction):0);
    return {
      sample(raw,now,live,force=false) {
        raw=Number.isFinite(raw)?Math.max(0,raw):0;
        const predicted=Number.isFinite(at)?estimate(now):raw, error=raw-predicted;
        if(force||!Number.isFinite(at)||now<at||running!==live||!live||Math.abs(error)>180) {
          anchor=shown=raw;correction=0;
        } else {
          anchor=predicted;
          correction=Math.max(-.12,Math.min(.12,error/600));
        }
        at=now;running=live;
      },
      read(now,duration=Infinity) {
        const predicted=Number.isFinite(at)?estimate(now):0;
        shown=Math.min(duration>0?duration:Infinity,Math.max(shown,predicted,0));
        return shown;
      }
    };
  }

  function bezelInterval(gpu,light) {
    // The border travels slowly; spare the compositor and decoder even when
    // the display can refresh faster than the moving artwork.
    return gpu ? (light?1000/30:1000/60) : (light?1000/20:1000/30);
  }

  // The haze follows the same clockwise perimeter coordinates as the neon.
  function heatEdgePose(phase,w,h){
    const perimeter=2*(w+h), d=(((1-phase)*perimeter%perimeter)+perimeter)%perimeter;
    const inset=39;
    let x,y,angle,corner;
    if(d<w){x=d;y=inset;angle=0;corner=Math.min(d,w-d);}
    else if(d<w+h){x=w-inset;y=d-w;angle=90;corner=Math.min(y,h-y);}
    else if(d<2*w+h){x=2*w+h-d;y=h-inset;angle=0;corner=Math.min(x,w-x);}
    else{x=inset;y=perimeter-d;angle=90;corner=Math.min(y,h-y);}
    return {x,y,angle,alpha:clamp(corner/72,0,1)};
  }

  // V11's edge renderer, isolated from its old fullscreen hooks and other effects.
  function makeV11Bezel(canvas, S, opts, onPalette=()=>{}, haze=null, artHaze=null) {
    const gpuCanvas=canvas.cloneNode?.(false), gpu=gpuCanvas&&makeV11GL(gpuCanvas);
    let gpuLive=!!gpu, surface=canvas, ctx=null;
    if(gpuLive){surface=gpuCanvas;canvas.replaceWith(surface);}
    else ctx=canvas.getContext("2d",{alpha:true});
    surface.dataset.renderer=gpuLive?"webgl":"2d";
    const cache=new Map(), palettes=new Map();
    const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)), mod=(x,y)=>(x%y+y)%y;
    let path, stamp=0, drawnSec=NaN, w0=0, h0=0, uri="", image="", audio=null, sequence=0, paletteSeq=0;
    let dead=false, paintNeeded=true, pos=.15, loudGlow=.45, neon=[222,222,228], targetColour=[222,222,228], coverTone=[177,132,255];
    const mixedColour=[0,0,0];
    let reportedMode="no-beat-data", nextPaint=-Infinity, priorInterval=NaN, priorLight=false,priorRenderMode=opts.renderMode;
    let speedSetting,themeSetting,accentSetting,glowSetting,pairSetting,aSetting,bSetting, colourA,colourB,heatSetting;
    let lastHaze=-Infinity,lastHazeColour=-Infinity;
    function showLens(node,show,light){
      if(!node)return;
      if(node.hidden===show)node.hidden=!show;
      if(show){
        const quality=light?"light":"full";
        if(node.dataset.heatQuality!==quality)node.dataset.heatQuality=quality;
      }
    }
    function moveLens(node,x,y,angle,alpha){
      if(!node||node.hidden)return;
      node.style.transform="translate3d("+x.toFixed(1)+"px,"+y.toFixed(1)+"px,0) translate(-50%,-50%) rotate("+angle.toFixed(1)+"deg)";
      node.style.opacity=alpha.toFixed(2);
    }
    function paintHaze(now,show,force,light=false,art=false,sec=0,lap=0){
      showLens(haze,show,light);
      showLens(artHaze,show&&art,light);
      if(!show){lastHaze=-Infinity;return;}
      if(!force&&now-lastHaze<(light?66:33))return;
      lastHaze=now;
      const {x,y,angle,alpha}=heatEdgePose(lap,w0,h0);
      const colour="rgb("+neon.map(v=>Math.round(v)).join(",")+")";
      if(force||now-lastHazeColour>=180){
        lastHazeColour=now;
        if(haze&&!haze.hidden&&haze.style.getPropertyValue("--heat-colour")!==colour)haze.style.setProperty("--heat-colour",colour);
        if(artHaze&&!artHaze.hidden&&artHaze.style.getPropertyValue("--heat-colour")!==colour)artHaze.style.setProperty("--heat-colour",colour);
      }
      moveLens(haze,x,y,angle,alpha*.82);
      const drift=sec*Math.PI*2/23;
      if(art)moveLens(artHaze,w0*(.54+.13*Math.sin(drift)),h0*(.51+.17*Math.cos(drift)),-8,.82);
    }
    const ease=x=>{x=clamp(x,0,1);return x*x*(3-2*x);};
    function phaseTravel(f, energy=.5) {
      // Spend more of this same beat's travel on a louder attack.
      const hit=.23+.14*(1-energy), hold=hit+.15;
      const forward=.66+.17*energy, recoil=.085+.13*energy;
      if(f<hit)return forward*ease(f/hit);
      if(f<hold)return forward;
      if(f<.69)return forward-recoil*ease((f-hold)/(.69-hold));
      return forward-recoil+(1-forward+recoil)*ease((f-.69)/.31);
    }
    const dbLevel=db=>Number.isFinite(db)?ease((db+43)/39):.5;
    function hex(s) {
      if (typeof s !== 'string' || !/^#?[0-9a-f]{6}$/i.test(s)) return null;
      const n=parseInt(s.replace('#',''),16); return [n>>16,(n>>8)&255,n&255];
    }
    function coverColour(data) {
      if (!data) return null;
      const prominent=hex(data.PROMINENT);
      const options=[prominent,hex(data.VIBRANT),hex(data.LIGHT_VIBRANT),hex(data.DESATURATED)].filter(Boolean);
      if (!options.length) return null;
      const chroma=c=>Math.max(...c)-Math.min(...c);
      const source=options.find(c=>chroma(c)>23)||options[0];
      const hi=Math.max(...source), lo=Math.min(...source);
      if(hi-lo<13) return [225,226,234];
      return source.map(c=>Math.round(30+223*(c-lo)/(hi-lo)));
    }
    function hues(c) {
      const hi=Math.max(...c),lo=Math.min(...c),d=hi-lo;
      if(!d)return 0;
      return mod(60*(hi===c[0]?(c[1]-c[2])/d:hi===c[1]?(c[2]-c[0])/d+2:(c[0]-c[1])/d+4),360);
    }
    function hsl(h,s,l) {
      const a=s*Math.min(l,1-l), f=n=>{
        const k=mod(n+h/30,12);
        return Math.round(255*(l-a*Math.max(-1,Math.min(k-3,9-k,1))));
      };
      return [f(0),f(8),f(4)];
    }
    function harmony(cover) {
      const hi=Math.max(...cover),lo=Math.min(...cover);
      if(hi-lo<25){
        return {edge:[177,132,255],mist:[107,76,183]};
      }
      // Match the dominant artwork hue. Lightness is raised for a visible
      // glow; artwork without a usable hue gets a visible violet fallback.
      const hue=hues(cover);
      return {edge:hsl(hue,.99,.60),mist:hsl(hue,.75,.54)};
    }
    function pixelsColour(data) {
      const bins=Array.from({length:24},()=>[0,0,0,0,0]);
      let gray=0, count=0;
      for(let y=2;y<30;y++) for(let x=2;x<30;x++) {
        const at=(y*32+x)*4;
        if(data[at+3]<128)continue;
        const r=data[at],g=data[at+1],b=data[at+2], hi=Math.max(r,g,b),lo=Math.min(r,g,b), d=hi-lo;
        gray+=(hi+lo)/2;count++;
        if(hi<34 || d<18) continue;
        const h=hi===r ? (g-b)/d : hi===g ? (b-r)/d+2 : (r-g)/d+4;
        const k=mod(Math.floor(h*4+.5),24), balance=(d/hi)**1.3*(.35+.65*hi/255);
        const q=bins[k];q[0]+=balance;q[1]+=r*balance;q[2]+=g*balance;q[3]+=b*balance;q[4]++;
      }
      if(!count)return null;
      const scores=bins.map((q,i)=>q[0]+.34*(bins[(i+1)%24][0]+bins[(i+23)%24][0]));
      const best=scores.indexOf(Math.max(...scores));
      if(scores[best]<Math.max(1.8,count*.023)) {
        const light=gray/count>104?241:193; return [light,light+3,light+7];
      }
      const q=bins[best][0]>0 ? bins[best] : bins[(best+1)%24][0]>bins[(best+23)%24][0] ? bins[(best+1)%24] : bins[(best+23)%24];
      const c=q.slice(1,4).map(v=>v/q[0]), lo=Math.min(...c), hi=Math.max(...c);
      return c.map(v=>Math.round(33+219*(v-lo)/Math.max(1,hi-lo)));
    }
    function reflectionAnchors(data){
      const out=[];
      for(const [x0,x1] of [[1,15],[17,31]]){
        let sum=0,atY=0,r=0,g=0,b=0;
        for(let y=3;y<29;y++)for(let x=x0;x<x1;x++){
          const i=(y*32+x)*4,a=data[i],c=data[i+1],d=data[i+2];
          if(data[i+3]<128)continue;
          const hi=Math.max(a,c,d),chroma=hi-Math.min(a,c,d);
          const weight=(hi/255)**3*(.3+chroma/255);
          sum+=weight;atY+=y*weight;r+=a*weight;g+=c*weight;b+=d*weight;
        }
        out.push(sum>1.8?{y:clamp(atY/sum/31*100,14,86),colour:[r,g,b].map(v=>Math.round(v/sum))}:null);
      }
      return out;
    }
    let cancelSample=null;
    function sampleCover(src) {
      return new Promise(resolve=>{
        if(typeof Image !== 'function') {resolve(null);return;}
        const im=new Image();
        let ended=false; const timer=setTimeout(()=>finish(null),1700);
        cancelSample=()=>{finish(null);im.removeAttribute("src");};
        function finish(result) {
          if(ended)return;
          cancelSample=null;
          ended=true;clearTimeout(timer);im.onload=im.onerror=null;resolve(result);
        }
        im.crossOrigin='anonymous';
        im.onerror=()=>finish(null);
        im.onload=()=>{
          try {
            const sample=document.createElement('canvas'); sample.width=sample.height=32;
            const cx=sample.getContext('2d',{willReadFrequently:true});
            cx.drawImage(im,0,0,32,32);
            const data=cx.getImageData(0,0,32,32).data;finish({colour:pixelsColour(data),anchors:reflectionAnchors(data)});
          } catch(_){finish(null);}
        };
        im.src=src;
      });
    }
    const STEPS=96;
    function shape(w,h) {
      const halfW=w/2, halfH=h/2, perimeter=2*(w+h);
      const offsets=Array.from({length:STEPS+1},(_,i)=>{
        // Canvas starts at 3 o'clock. Convert every ray to distance around
        // the actual perimeter so the beat's travel speed survives resizing.
        const a=i/STEPS*2*Math.PI, dx=Math.cos(a), dy=Math.sin(a);
        const xRatio=halfW/Math.max(1e-9,Math.abs(dx));
        const yRatio=halfH/Math.max(1e-9,Math.abs(dy));
        const edge=Math.min(xRatio,yRatio);
        const x=halfW+dx*edge, y=halfH+dy*edge;
        const d=xRatio<=yRatio ? (dx>=0?w+y:2*w+h+h-y)
          : (dy>=0?w+h+w-x:x);
        return d/perimeter;
      });
      return {w,h,offsets,rails:v11EdgeRails(w,h)};
    }
    function ordered(rows, map) {
      if (!Array.isArray(rows)) return [];
      return rows.map(map).filter(x=>Number.isFinite(x.start) && x.start >= 0).sort((a,b)=>a.start-b.start);
    }
    function normalise(data) {
      if (!data || typeof data !== 'object') return null;
      if (data.body || data.data) {
        data=data.body || data.data;
        if (typeof data==='string') {try {data=JSON.parse(data);} catch (_) {return null;}}
      }
      if (!data || typeof data !== 'object') return null;
      const beats = ordered(data.beats, b=>({start:+b.start,duration:+b.duration}))
        .filter((b,i,all)=>i===0||b.start>all[i-1].start);
      beats.forEach((b,i)=>{
        b.index=i;const next=beats[i+1]?.start-b.start;b.next=next;
        if (!(b.duration>0.22 && b.duration<1.4) && next>0.22 && next<1.4) b.duration=next;
      });
      const sections = ordered(data.sections, b=>({start:+b.start,tempo:+b.tempo}));
      const valid=(v)=>v===null||v===undefined||v===''?NaN:Number(v);
      const segments = ordered(data.segments, b=>({start:+b.start,duration:valid(b.duration),
        loud:valid(b.loudness_max), from:valid(b.loudness_start),
        peak:valid(b.loudness_max_time), end:valid(b.loudness_end)})).filter(b=>Number.isFinite(b.loud));
      beats.forEach(b=>{
        let hit=at(segments,b.start+.085);
        if(!hit || b.start-hit.start>Math.max(.45,hit.duration||0))hit=null;
        b.power=hit?dbLevel(hit.loud):.5;
      });
      const bpm = Number(data.track?.tempo);
      if (!beats.length && !sections.some(x=>x.tempo>=48 && x.tempo<=235) && !(bpm>=48 && bpm<=235)) return null;
      return { beats,sections,segments,bpm };
    }
    function at(rows, sec) {
      let a=0,b=rows.length;
      while(a<b) { const n = (a+b)>>>1; if (rows[n].start<=sec) a=n+1; else b=n; }
      return rows[a-1];
    }
    function songLevel(seg,sec) {
      if(!seg)return null;
      const t=Math.max(0,sec-seg.start);
      if(t>Math.max(.55,(seg.duration||0)+.15))return null;
      const peak=clamp(seg.peak||.055,.025,.25);
      const dur=Math.max(peak+.04,seg.duration||.32);
      const from=Number.isFinite(seg.from)?seg.from:seg.loud-7;
      const end=Number.isFinite(seg.end)?seg.end:seg.loud-6;
      const v=t<peak?from+(seg.loud-from)*ease(t/peak):
        seg.loud+(end-seg.loud)*ease((t-peak)/(dur-peak));
      return dbLevel(v);
    }

    function rhythm(sec) {
      if(!audio)return {marker:-1,pulse:0};
      const b=at(audio.beats,sec), section=at(audio.sections,sec), seg=at(audio.segments,sec);
      if(!b)return {marker:-1,pulse:0,level:songLevel(seg,sec)};
      const ok=x=>Number.isFinite(x)&&x>=48&&x<=235;
      const interval=b.next>.22&&b.next<1.6?b.next:b.duration>.22&&b.duration<1.4?b.duration:60/(ok(section?.tempo)?section.tempo:ok(audio.bpm)?audio.bpm:112);
      const age=sec-b.start;
      const pulse=Math.exp(-Math.max(0,age)*9);
      return {marker:b.start,index:b.index,interval,pulse,power:b.power,level:songLevel(seg,sec)};
    }

    function draw(now) {
      const breath=.5+.5*Math.sin(now*.0041), energy=(.49+.72*loudGlow+.055*breath)*opts.glow/38;
      if(gpuLive){
        gpu.paint(pos,energy,(neon[0]*.955+11.475)/255,(neon[1]*.955+11.475)/255,(neon[2]*.955+11.475)/255);
        return;
      }
      const {offsets,rails,w,h}=path;
      const c=neon.map(x=>Math.round(x+(255-x)*.045)).join(',');
      const gradient=ctx.createConicGradient(0,w/2,h/2);
      for(let i=0;i<=STEPS;i++){
        const d=mod(1-offsets[i]-pos+.5,1)-.5;
        const sigma=d<0?.34:.17;
        const intensity=Math.exp(-.5*(d/sigma)**2)*ease((.50-Math.abs(d))/.115);
        // Only the travelling bloom. No fixed band or constant alpha floor.
        gradient.addColorStop(i/STEPS,'rgba('+c+','+clamp(energy*intensity,0,.97).toFixed(4)+')');
      }
      ctx.fillStyle=gradient;
      for(const rect of rails) {
        ctx.clearRect(...rect);
        ctx.fillRect(...rect);
      }
      if(path.mask){
        // Erase only within the four rails. A source-in pass would require
        // an intermediate surface spanning the transparent middle too.
        ctx.globalCompositeOperation="destination-out";
        const sx=path.mask.width/w,sy=path.mask.height/h;
        for(const [x,y,dx,dy] of rails)
          ctx.drawImage(path.mask,x*sx,y*sy,dx*sx,dy*sy,x,y,dx,dy);
        ctx.globalCompositeOperation="source-over";
      }
    }
    function refreshTrack(next, art) {
      cancelSample?.();
      if (next!==uri) {
        uri=next; audio=null; pos=.15; loudGlow=.45; paintNeeded=true;
        coverTone=[177,132,255]; image=""; ++paletteSeq;onPalette(null);
        const id=++sequence;
        reportedMode="no-beat-data";
        if (/^spotify:track:[a-z0-9]{22}$/i.test(uri) && typeof S.getAudioData==="function") {
          if(cache.has(uri)) {
            audio=cache.get(uri); reportedMode=audio?.beats.length?"beat-markers":"no-beat-data";
          } else {
            const key=uri;
            Promise.resolve().then(()=>S.getAudioData(key)).then(data=>{
              if(dead||id!==sequence)return;
              audio=normalise(data);reportedMode=audio?.beats.length?"beat-markers":"no-beat-data";
              if(cache.size>=12)cache.delete(cache.keys().next().value);
              cache.set(key,audio);
              paintNeeded=true;
            }).catch(()=>{});
          }
        }
      }
      if(art===image)return;
      image=art;
      const version=++paletteSeq, key=uri;
      if(!art){onPalette(null);return;}
      onPalette(null);
      Promise.resolve(palettes.get(art)||sampleCover(art)).then(async(sample)=>{
        let colour=sample?.colour;
        if(dead||version!==paletteSeq)return;
        if(colour){
          if(palettes.size>=24)palettes.delete(palettes.keys().next().value);
          palettes.set(art,sample);
        } else if(key) {
          try {colour=coverColour(await S.colorExtractor?.(key));} catch {}
        }
        if(dead||version!==paletteSeq)return;
        if(colour)coverTone=harmony(colour).edge;
        onPalette(colour,sample?.anchors);
        paintNeeded=true;
      }).catch(()=>{});
    }
    // Cache the feather once at raster size. The 2D fallback can then tint
    // just the rails, without a full-window CSS mask on every video frame.
    function cacheFeather(){
      if(!ctx.createLinearGradient||!canvas.ownerDocument)return;
      const mask=canvas.ownerDocument.createElement("canvas");
      mask.width=canvas.width;mask.height=canvas.height;
      const brush=mask.getContext("2d");
      if(!brush){canvas.style.removeProperty("mask-image");return;}
      brush.setTransform(mask.width/w0,0,0,mask.height/h0,0,0);
      brush.fillRect(0,0,w0,h0);
      brush.globalCompositeOperation="destination-out";
      for(const [x,y,dx,dy] of [[0,0,0,85],[0,h0,0,-85],[0,0,85,0],[w0,0,-85,0]]){
        const ramp=brush.createLinearGradient(x,y,x+dx,y+dy);
        for(const [distance,opacity] of [[0,1],[2,.97],[6,.4],[10,.17],[29,.053],[51,.008],[85,0]])
          ramp.addColorStop(distance/85,"rgba(255,255,255,"+opacity+")");
        brush.fillStyle=ramp;brush.fillRect(0,0,w0,h0);
      }
      path.mask=mask;
      canvas.style.maskImage="none";
    }
    function raster() {
      const limit=priorLight?.48:opts.renderMode==="auto"?.65:.85;
      const dpr=Math.min(limit,window.devicePixelRatio||1,1920/w0,1080/h0);
      if(gpuLive){gpu.resize(w0,h0,dpr);path=true;}
      else if(ctx){
        canvas.width=Math.round(w0*dpr);canvas.height=Math.round(h0*dpr);
        ctx.setTransform(canvas.width/w0,0,0,canvas.height/h0,0,0);
        path=shape(w0,h0);cacheFeather();
      }
      paintNeeded=true;
    }
    function resize(width,height) {
      if((!ctx&&!gpuLive)||width===w0&&height===h0||width<100||height<70)return;
      w0=width;h0=height;raster();
    }
    function fallBack(e) {
      if(dead||!gpuLive)return;
      // The existing DOM canvas regains a fresh 2D context without losing playback.
      gpuCanvas.removeEventListener("webglcontextlost",fallBack);
      gpuCanvas.replaceWith(canvas);surface=canvas;surface.dataset.renderer="2d";
      surface.hidden=true;gpuLive=false;path=null;
      ctx=canvas.getContext("2d",{alpha:true});if(w0&&h0)raster();
    }
    if(gpuLive)gpuCanvas.addEventListener("webglcontextlost",fallBack);
    function updateSettings(){
      if(speedSetting===opts.neon&&themeSetting===opts.theme&&accentSetting===opts.bezelAccent&&
        glowSetting===opts.glow&&pairSetting===opts.neonPair&&aSetting===opts.neonA&&bSetting===opts.neonB&&heatSetting===opts.heatShimmer)return;
      speedSetting=opts.neon;themeSetting=opts.theme;accentSetting=opts.bezelAccent;glowSetting=opts.glow;
      pairSetting=opts.neonPair;aSetting=opts.neonA;bSetting=opts.neonB;heatSetting=opts.heatShimmer;
      const colours=neonColors({...opts,accent:opts.bezelAccent},"#ffffff").map(hex);
      colourA=colours[0]; colourB=colours[1]; paintNeeded=true;
    }
    function setColours() {
      if(opts.theme==="mono")targetColour=opts.bezelAccent==="mix"?colourB:colourA;
      else if(opts.bezelAccent==="art")targetColour=coverTone;
      else if(opts.bezelAccent==="mix") {
        const blend=.5-.5*Math.cos(pos*2*Math.PI);
        targetColour=mixedColour;
        targetColour[0]=colourA[0]+(colourB[0]-colourA[0])*blend;
        targetColour[1]=colourA[1]+(colourB[1]-colourA[1])*blend;
        targetColour[2]=colourA[2]+(colourB[2]-colourA[2])*blend;
      } else targetColour=colourA;
    }
    function step(now,sec,live,allowed,light,next,art) {
      if(dead||(!gpuLive&&!ctx)||!path)return;
      const show=opts.neonEnabled&&opts.glow>0&&allowed&&!document.hidden&&(gpuLive||typeof ctx.createConicGradient==="function");
      if(surface.hidden!==!show)surface.hidden=!show;
      const sampleArt=(opts.mesh||opts.innerReflection||opts.bezelAccent==="art")&&opts.theme!=="mono"?art:"";
      if(next!==uri||sampleArt!==image)refreshTrack(next,sampleArt);
      if(!show){paintHaze(now,false);stamp=0;paintNeeded=true;return;}
      if(!opts.heatShimmer)paintHaze(now,false);
      if(light!==priorLight||opts.renderMode!==priorRenderMode){priorLight=light;priorRenderMode=opts.renderMode;raster();}
      updateSettings();
      // Keep the last visible position on pause, not a black preview.
      if(!live&&!paintNeeded&&sec===drawnSec){stamp=0;return;}
      const interval=bezelInterval(gpuLive,light);
      if(interval!==priorInterval){priorInterval=interval;nextPaint=-Infinity;}
      if(live&&!paintNeeded&&now+.75<nextPaint)return;
      nextPaint=interval?Math.max(now+interval*.5,nextPaint+interval):now;
      const dt=stamp?Math.max(0,Math.min((now-stamp)/1000,.06)):0;
      stamp=now;
      const b=rhythm(sec), rate=edgeSweepRate(opts.neon);
      const wanted=b.level==null ? (b.marker>=0 ? .42+.29*b.pulse : .52)
        : clamp(.10+.76*b.level+.13*(b.marker>=0?b.pulse:0),.12,1);
      loudGlow+=(wanted-loudGlow)*(1-Math.exp(-dt*(wanted>loudGlow?23:10)));
      const f=b.marker>=0?clamp((sec-b.marker)/b.interval,0,1):0;
      const push=b.marker>=0?rate*b.interval*(phaseTravel(f,b.power)-f)*.15:0;
      pos=mod(.15+sec*rate+push,1);
      setColours();
      for(let i=0;i<3;i++)neon[i]+=(targetColour[i]-neon[i])*(dt?1-Math.exp(-dt*5):1);
      const beatMode=b.marker>=0?reportedMode:"free-drift";
      if(surface.dataset.beatMode!==beatMode)surface.dataset.beatMode=beatMode;
      draw(now);if(haze||artHaze)paintHaze(now,opts.heatShimmer,paintNeeded,light,!!art,sec,pos);drawnSec=sec;paintNeeded=false;

    }
    return {resize,step,close(){
      if(dead)return;
      dead=true;++sequence;++paletteSeq;cancelSample?.();
      if(gpuLive)gpuCanvas.removeEventListener("webglcontextlost",fallBack);
      gpu?.close();
      if(ctx){canvas.width=1;canvas.height=1;}
      path=null;ctx=null;audio=null;cache.clear();palettes.clear();
    }};
  }

  // Read-only helpers. No player commands, audio analysis or playlist writes.
  function mixPlaylist(value){
    if(typeof value!=="string")return "";
    const match=value.trim().match(/^(?:spotify:playlist:|\/playlist\/|https:\/\/open\.spotify\.com\/playlist\/)([A-Za-z0-9]{22})\/?(?:[?#].*)?$/);
    return match?.[1]||"";
  }
  function mixTrack(row){
    const t=row?.contextTrack||row?.track||row?.item||row;
    if(!spotifyTrackUri.test(t?.uri||""))return null;
    const m=t.metadata||{}, f=t.audioFeatures||t.audio_features||m;
    const number=(value,min,max)=>{
      if(typeof value!=="number"&&!(typeof value==="string"&&/^\d+(?:\.\d+)?$/.test(value)))return null;
      return Number(value)>=min&&Number(value)<=max?Number(value):null;
    };
    let key=String(f.camelot||m.camelot||f.key||t.key||"").trim().toUpperCase();
    if(!/^(?:[1-9]|1[0-2])[AB]$/.test(key)){
      const pitch=number(f.key??t.key,0,11), mode=number(f.mode??t.mode,0,1);
      key=Number.isInteger(pitch)&&Number.isInteger(mode)
        ? (mode?[8,3,10,5,12,7,2,9,4,11,6,1]:[5,12,7,2,9,4,11,6,1,8,3,10])[pitch]+(mode?"B":"A"):"";
    }
    const artist=m.artist_name||t.artists?.[0]?.name;
    return {uri:t.uri,name:String(m.title||t.name||t.title||t.uri)+(artist?" · "+artist:""),
      bpm:number(f.tempo??f.bpm??m.bpm??t.bpm??t.tempo,1,400),key,
      energy:number(f.energy??t.energy,0,1)};
  }
  function mixPair(a,b){
    if(!a||!b)return null;
    const reasons=[];
    let cost=0,weight=0;
    if(a.bpm&&b.bpm){
      const gap=Math.abs(a.bpm-b.bpm);
      cost+=.55*Math.min(1,gap/(.12*a.bpm));weight+=.55;
      reasons.push(Number(gap.toFixed(1))+" BPM apart");
    }
    if(a.key&&b.key){
      const step=Math.abs(parseInt(a.key,10)-parseInt(b.key,10));
      const near=step===0||((step===1||step===11)&&a.key.slice(-1)===b.key.slice(-1));
      cost+=.35*(a.key===b.key?0:near?.22:1);weight+=.35;
      reasons.push(a.key===b.key?"same key":near?"related keys":"key change");
    }
    if(!reasons.length)return null;
    if(a.energy!=null&&b.energy!=null){
      const gap=Math.abs(a.energy-b.energy);
      cost+=.1*gap;weight+=.1;
      reasons.push("energy difference "+gap.toFixed(2));
    }
    return {cost:cost/weight+.3*(1-weight),reason:reasons.join(" · ")};
  }
  function mixOrder(start,tracks,limit=12){
    if(!start)return [];
    const remaining=new Map(tracks.filter(t=>t&&t.uri!==start.uri).map(t=>[t.uri,t]));
    const order=[];
    let previous=start;
    while(remaining.size&&order.length<limit){
      let best=null;
      for(const track of remaining.values()){
        const pair=mixPair(previous,track);
        if(pair&&(!best||pair.cost<best.cost))best={track,...pair};
      }
      if(!best)break;
      order.push(best);previous=best.track;remaining.delete(previous.uri);
    }
    return order;
  }
  function mixNavigate(history,id){
    if(!/^[A-Za-z0-9]{22}$/.test(id)||typeof history?.push!=="function")return false;
    try{return history.push("/playlist/"+id)!==false;}catch{return false;}
  }

  if (typeof window === "undefined") {
    if (typeof module !== "undefined") module.exports = { cueTime,makeClipRecorder,mixPlaylist,mixTrack,mixPair,mixOrder,mixNavigate,indexAt, parseLRC, spotifyRows, estimate, timeline, kind, phaseTravel, letterCues, graphemes, matchesRecording, threadRows, coverPose, legacyNeonLaps, coverLayers, coverDriftTransform, entrance, kineticPose, kineticDuration, wordRiseFrames, mapStyles, lyricPrefs, lyricSongStore, groupedBounceWindow, boxWordBounce, heatEdgePose, lyricRoutePoint, lyricMapLabel, bubbleLead, lyricWidths, neonColors, neonPeriod, boxOptions, renderSample, neonGradient, neonPhaseCorrection, makeV11Bezel, makeMotionPlayhead, canvasFraming, coverReveal, edgeSweepRate, canvasDriftScale, v11EdgeRails, v11RailVertices, bezelInterval, looksLikeSpotifyCanvas, findNativeCanvas, directCanvasURL, mountNativeCanvas, strictM8tecMatch, artworkVariant, singlePublicArtworkMedia, resolveM8tec, resolveNopxx, resolveAppleMotion, normalizeArtName, splitArtArtists, communityMediaURL, matchCommunityCover, resolveCommunity, communityIndex, exactAppleAlbum, exactAppleArtwork, resolveSharpArtwork, compatibleAppleArtwork, mountAlbumMotion, clipTime, clipBounds, clipRegion, clipCleanRegion, clipCadenceInset, clipFPS, clipMimeOptions, phoneClipSettings, phoneClipArgs, phoneFramePacing, phoneCaptureDelivery, phoneEncoderPacing, makePhoneClipRecovery, makeClipShare, clipSourceLabel, chooseClipCodec, localAlbumKey, validLocalArtwork, mountLocalArtwork };
    return;
  }
  if (window !== window.top || window.__spicyGlowV1 || window.__spicyGlowTestV1) return;
  window.__spicyGlowV1 = true; window.__spicyGlowTestV1 = true;
  const KEY = "spicyGlow.settings.v2";
  const defaults = { mode: "mixed", glow: 100, shade: 50, offset: 0, timeline: false, lyricWidth:160,
    theme:"original", bezelAccent:"art", clock: true, intro: true, coverMotion: true, innerReflection:true, rail: true, reduce: false, mesh:false, bgEffect:"none", mixStyle:"dissolve", mixSeconds:8, mixBefore:8, karaoke:false, fileOnly:false, lrclib: false, accent: "ice", neon: "strong", neonA:"#805bff", neonB:"#31d8ed", neonPair:"custom", boxStyle:"bubble", renderMode:"auto", performanceV2:true, artSource: "spotify", m8Fallback:true, communityArt:true, animatedCoverV2:true, nopxxFallback:false, canvasFrame:"top", canvasZoom:0, canvasX:50, canvasY:0, canvasFramingV2:true, canvasFramingV3:true, lyricMotion:true, neonEnabled:true, heatShimmer:false };
  const opts = { ...defaults };
  
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || localStorage.getItem("spicyGlowTest.settings.v2") || "{}");
    if(saved?.lightRender===true&&!renderModes.includes(saved.renderMode))opts.renderMode="light";
    for (const key in defaults) if (typeof saved?.[key] === typeof defaults[key]) opts[key] = saved[key];
    if (!saved?.canvasFramingV2 && saved?.canvasFrame==="trim" &&
        (saved.canvasZoom??0)===0 && (saved.canvasX??50)===50 && (saved.canvasY??41)===41) {
      opts.canvasFrame=defaults.canvasFrame;opts.canvasY=defaults.canvasY;
    }
    opts.canvasFramingV2=true;
    if (!saved?.canvasFramingV3 && saved?.canvasFrame==="fill" &&
        (saved.canvasZoom??0)===0 && (saved.canvasX??50)===50 && (saved.canvasY??24)===24) {
      opts.canvasFrame="top";opts.canvasY=0;
    }
    opts.canvasFramingV3=true;
    if(!saved?.animatedCoverV2){opts.m8Fallback=true;opts.communityArt=true;}
    opts.animatedCoverV2=true;
    if(!saved?.performanceV2&&opts.renderMode==="full")opts.renderMode="auto";
    opts.performanceV2=true;
    if (saved?.glow===0 && typeof saved.neonEnabled!=="boolean") { opts.neonEnabled=false; opts.glow=defaults.glow; }
  } catch {}
  Object.assign(opts,lyricPrefs(opts.offset,opts.lyricWidth));
  const songLyrics=lyricSongStore({getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v)});
  if(!["original","mono"].includes(opts.theme))opts.theme="original";
  if(!boxOptions.includes(opts.boxStyle))opts.boxStyle="bubble";
  if(!renderModes.includes(opts.renderMode))opts.renderMode="auto";
  opts.neonA=colorValue(opts.neonA); opts.neonB=colorValue(opts.neonB,"#31d8ed");
  if (!["spotify","photo","vibe"].includes(opts.artSource)) opts.artSource="spotify"; opts.shade=50; opts.coverMotion=true; opts.lyricWidth=160; opts.timeline=false; opts.heatShimmer=false;
  if(!["fill","fit","trim","full","top"].includes(opts.canvasFrame))opts.canvasFrame="top";
  for(const key of ["canvasZoom","canvasX","canvasY"])opts[key]=clamp(Number.isFinite(opts[key])?opts[key]:defaults[key],0,100);
  if(!["art","ice","custom","mix"].includes(opts.bezelAccent))opts.bezelAccent="art";
  if(!["normal","strong","ultra"].includes(opts.neon))opts.neon="normal";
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
:host([data-clip]) {background:#000!important}
.stage.clip-exporting :is(.tools,.seek,.rail,.panel,.traffic,.dock,.clock,.v11-bezel,.heat-shimmer) {display:none!important}
.clip-encoded-preview {display:block;width:min(100%,230px);max-height:37vh;object-fit:contain;background:#090c14;border-radius:9px;margin:7px auto 0}
.clip-quality-note {font-variant-numeric:tabular-nums}
.stage.clip-mobile {inset:auto;left:50%;top:50%;width:min(100vw,56.25vh);height:min(100vh,177.7778vw);transform:translate(-50%,-50%);container-type:inline-size;--v:1.12cqw;--u:1.5cqw}
.stage.clip-mobile .conversation {width:88%;top:47%;font-size:clamp(13px,5.25cqw,54px);gap:3.4cqw}
.stage.clip-mobile .bubble {max-width:82%}
.stage.clip-mobile .map {width:87%;max-width:87%}
.stage.clip-mobile .clock {top:13%}
.stage.clip-mobile .time {font-size:14cqw}
.stage.clip-mobile .day {font-size:3.8cqw}
.clip-range input {width:7em;padding:3px 6px;border:1px solid #8997b372;background:#111827;border-radius:7px}
.clip-range label {gap:7px}
.clip-range button {padding:5px 9px}
.clip-cadence {position:absolute;top:0;left:0;width:6px;height:6px;z-index:21;pointer-events:none;contain:strict}
.clip-marker {position:absolute;z-index:20;left:12%;top:12%;width:90px;height:30px;pointer-events:none}
.clip-download[aria-disabled=true] {display:none}
.clip-download {color:#b5dfff}
.clip-saved-toast {position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:100;max-width:90vw;
  padding:10px 16px;border:1px solid #8ce1b6;border-radius:12px;background:#102a21;color:#edfff6;
  font:600 14px system-ui;text-align:center;overflow-wrap:anywhere;pointer-events:none}
.clip-saved-toast:empty {display:none}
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
.colour-mesh {display:none}
.wall.mesh .colour-mesh {
  display:block;position:absolute;inset:-7%;pointer-events:none;opacity:.36;
  background:radial-gradient(ellipse at 22% 26%,var(--reflect-left,var(--album-fill,#827be8)),transparent 56%),
    radial-gradient(ellipse at 76% 65%,var(--reflect-right,var(--album-fill,#4dd7da)),transparent 53%),
    radial-gradient(ellipse at 40% 91%,var(--album-fill,#eb8ad3),transparent 46%);
  animation:mesh-drift 15s ease-in-out infinite alternate;
}
@keyframes mesh-drift {from{transform:translate3d(-5%,3%,0)}to{transform:translate3d(5%,-4%,0)}}
.stage.pause .wall.mesh .colour-mesh {animation-play-state:paused}
.stage[data-theme=mono] .wall.mesh .colour-mesh {display:none}
.kinetic-word.singing .word-ink {color:#fff5a5;text-shadow:0 1px 3px #131432,0 0 .38em #ffcf7199}
.voice-line {display:block;font-size:.74em;font-weight:550;opacity:.83}
.wall { position:absolute; inset:0; overflow:hidden; background:#08090d; }
.art, .cover-video { position:absolute; width:100%; height:100%; inset:0; pointer-events:none }
.cover-video { object-fit:cover; opacity:.93; pointer-events:none; transform:var(--art-drift,none); filter:contrast(1.05) saturate(1.07) }
.stage.mini .cover-video { transform:var(--art-drift,none) }
.stage .cover-video.canvas-visual {
  object-fit:cover; object-position:var(--canvas-focus-x,50%) var(--canvas-focus-y,50%); opacity:1;
  transform:var(--art-drift,translate3d(0,0,0))
    translate3d(var(--canvas-pan-x,0%),var(--canvas-pan-y,0%),0) scale(var(--canvas-frame-zoom,1));
}
.stage[data-canvas-frame="fit"] .cover-video.canvas-visual,
.stage[data-canvas-frame="full"] .cover-video.canvas-visual {object-fit:contain;object-position:center;transform:none}
.stage[data-canvas-frame="top"] .wall :is(.art,.cover-video.canvas-visual) {
  inset:0 0 auto; width:100%; height:auto; object-fit:contain; object-position:top center; transform:none
}
.stage[data-canvas-frame="top"] .wall .art {transform:var(--art-drift,none);transform-origin:50% min(50%,44vh)}
.stage[data-canvas-frame="top"] .wall,
.stage[data-canvas-frame="full"] .wall.playing-cover {
  background:#182634;
  background:radial-gradient(75% 78% at 52% 42%,color-mix(in srgb,var(--album-fill,#607c9b) 25%,#141623),#101116 82%);
}
.stage:is([data-canvas-frame="full"],[data-canvas-frame="top"]) .wall.playing-cover .shade {background:rgba(5,8,19,calc(var(--shade,.5)*.75))}
.stage[data-canvas-frame="full"] .wall .art {object-fit:contain;object-position:center;transform:none}
.stage[data-canvas-frame="full"]:not(.mini) .wall {background-color:#101116}
.wall.playing-cover .art { visibility:hidden;will-change:auto }
.art:not([hidden]) {will-change:transform}
.cover-video.canvas-visual:not([hidden]) {will-change:transform}
.stage:is([data-canvas-frame="fit"],[data-canvas-frame="full"],[data-canvas-frame="top"]) .cover-video.canvas-visual {will-change:auto}
.stage .wall::after {content:"";position:absolute;inset:0;pointer-events:none;opacity:0}
.stage[data-inner-reflection="on"]:is(.wide,.live):not(.light-render,.still,.clip-exporting,[data-theme="mono"]) .wall::after {
  opacity:1;
  background:radial-gradient(ellipse 10% 37% at 0% var(--reflect-y-left,50%),color-mix(in srgb,var(--reflect-left,transparent) 30%,transparent),transparent 97%),
    radial-gradient(ellipse 10% 37% at 100% var(--reflect-y-right,50%),color-mix(in srgb,var(--reflect-right,transparent) 30%,transparent),transparent 97%);
}
.art {
  object-fit:cover; object-position:center;
  transform:var(--art-drift,none); filter:contrast(1.06) saturate(1.08);
}
.light-render .pin:after { animation:none; opacity:0 }
.stage.light-render .panel { --panel-tint:#171a2af5 }
.stage.mini .art { transform:var(--art-drift,none) }
.shade { position:absolute; inset:0; background:rgba(5,8,19,var(--shade,.23)) }
.bg-fx{position:absolute;inset:-12%;pointer-events:none;opacity:0;transition:opacity .6s}
.stage[data-bg-effect="liquid"] .bg-fx{opacity:1;backdrop-filter:blur(22px) saturate(1.5);-webkit-backdrop-filter:blur(22px) saturate(1.5);background:radial-gradient(55% 45% at 25% 30%,color-mix(in srgb,var(--album-fill,#7c6cff) 42%,transparent),transparent 70%),radial-gradient(50% 42% at 78% 68%,color-mix(in srgb,var(--reflect-left,#31d8ed) 36%,transparent),transparent 70%),radial-gradient(45% 40% at 60% 18%,color-mix(in srgb,var(--reflect-right,#ff2ea6) 30%,transparent),transparent 70%);animation:bg-liquid 16s ease-in-out infinite alternate}
@keyframes bg-liquid{from{transform:translate3d(-4%,2%,0) scale(1.08) rotate(-1.2deg)}50%{transform:translate3d(3%,-3%,0) scale(1.16) rotate(1deg)}to{transform:translate3d(5%,3%,0) scale(1.1) rotate(-.6deg)}}
.stage[data-bg-effect="ripple"] .bg-fx{opacity:1;backdrop-filter:blur(10px) saturate(1.35);-webkit-backdrop-filter:blur(10px) saturate(1.35);background:repeating-radial-gradient(circle at 50% 55%,transparent 0 46px,rgba(255,255,255,.10) 47px 49px,transparent 50px 92px);animation:bg-ripple 9s ease-in-out infinite alternate}
@keyframes bg-ripple{from{transform:scale(1) translate3d(-2%,1%,0)}to{transform:scale(1.22) translate3d(2%,-2%,0)}}
.stage[data-bg-effect="glassflow"] .bg-fx{opacity:1;backdrop-filter:blur(16px) saturate(1.4);-webkit-backdrop-filter:blur(16px) saturate(1.4);background:linear-gradient(115deg,transparent 20%,rgba(255,255,255,.16) 42%,transparent 58%),radial-gradient(60% 50% at 30% 75%,color-mix(in srgb,var(--album-fill,#7c6cff) 34%,transparent),transparent 70%);background-size:220% 220%,100% 100%;animation:bg-glass 13s ease-in-out infinite alternate}
@keyframes bg-glass{from{background-position:0% 40%,0 0;transform:translate3d(-3%,2%,0) scale(1.08)}to{background-position:100% 60%,0 0;transform:translate3d(3%,-2%,0) scale(1.13)}}
.stage[data-bg-effect="aurora"] .bg-fx{opacity:1;backdrop-filter:blur(26px) saturate(1.7);-webkit-backdrop-filter:blur(26px) saturate(1.7);background:conic-gradient(from 210deg at 55% 45%,transparent,color-mix(in srgb,var(--reflect-left,#31d8ed) 38%,transparent),transparent 32%,color-mix(in srgb,var(--reflect-right,#ff2ea6) 34%,transparent),transparent 62%,color-mix(in srgb,var(--album-fill,#7c6cff) 38%,transparent),transparent);animation:bg-aurora 20s ease-in-out infinite alternate}
@keyframes bg-aurora{from{transform:rotate(-4deg) scale(1.15) translate3d(-3%,2%,0)}to{transform:rotate(5deg) scale(1.28) translate3d(3%,-3%,0)}}
.stage[data-bg-effect="caustics"] .bg-fx{opacity:1;backdrop-filter:blur(8px) saturate(1.3);-webkit-backdrop-filter:blur(8px) saturate(1.3);background:repeating-linear-gradient(35deg,transparent 0 34px,rgba(255,255,255,.10) 35px 37px,transparent 38px 72px),repeating-linear-gradient(-55deg,transparent 0 42px,rgba(160,230,255,.12) 43px 45px,transparent 46px 86px);animation:bg-caustics 12s ease-in-out infinite alternate}
@keyframes bg-caustics{from{transform:translate3d(-4%,-2%,0) scale(1.1)}to{transform:translate3d(4%,3%,0) scale(1.18)}}

.stage[data-bg-effect="liquidglass"] .bg-fx{opacity:1;backdrop-filter:blur(18px) saturate(1.55) brightness(1.05);-webkit-backdrop-filter:blur(18px) saturate(1.55) brightness(1.05);background:radial-gradient(58% 46% at 24% 28%,color-mix(in srgb,var(--album-fill,#7c6cff) 40%,transparent),transparent 72%),radial-gradient(52% 44% at 79% 70%,color-mix(in srgb,var(--reflect-left,#31d8ed) 34%,transparent),transparent 72%),linear-gradient(118deg,rgba(255,255,255,.14),transparent 34%,rgba(255,255,255,.06) 58%,transparent 78%);animation:bg-liquidglass 22s ease-in-out infinite alternate;will-change:transform}
.stage[data-bg-effect="liquidglass"] .bg-fx::before{content:"";position:absolute;inset:-18%;background:repeating-radial-gradient(ellipse 62% 34% at 38% 42%,transparent 0 54px,rgba(255,255,255,.10) 55px 57px,transparent 58px 112px),repeating-radial-gradient(ellipse 54% 30% at 68% 62%,transparent 0 64px,rgba(190,240,255,.09) 65px 67px,transparent 68px 128px);animation:bg-waterwaves 26s ease-in-out infinite alternate;will-change:transform}
.stage[data-bg-effect="liquidglass"] .bg-fx::after{content:"";position:absolute;inset:-10%;background:linear-gradient(105deg,transparent 28%,rgba(255,255,255,.18) 46%,rgba(255,255,255,.05) 54%,transparent 70%);background-size:240% 100%;animation:bg-glassshine 18s ease-in-out infinite alternate;will-change:transform,background-position}
@keyframes bg-liquidglass{from{transform:translate3d(-3.5%,1.8%,0) scale(1.09) rotate(-.8deg)}50%{transform:translate3d(2.4%,-2.2%,0) scale(1.15) rotate(.6deg)}to{transform:translate3d(4%,2.6%,0) scale(1.11) rotate(-.4deg)}}
@keyframes bg-waterwaves{from{transform:translate3d(-4%,-1.5%,0) scale(1.04)}to{transform:translate3d(4%,2%,0) scale(1.12)}}
@keyframes bg-glassshine{from{background-position:0% 0;transform:translate3d(-2%,0,0)}to{background-position:100% 0;transform:translate3d(2%,0,0)}}
.stage.bg-lowfps[data-bg-effect="liquidglass"] .bg-fx{backdrop-filter:blur(12px) saturate(1.4);-webkit-backdrop-filter:blur(12px) saturate(1.4)}

.next-cover{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;pointer-events:none;will-change:opacity,transform,filter}
.mix-editor label{display:block;color:#cbd6e7;font-size:13px;margin:10px 0}
.mix-editor input[type=range]{width:100%}.mix-lines{width:100%;height:auto;background:#0b0f18;border:1px solid #ffffff1f;border-radius:12px;margin:8px 0}
.fps-badge{position:absolute;right:14px;bottom:12px;z-index:9;padding:4px 10px;border-radius:999px;background:rgba(8,10,18,.55);color:#dff6ff;font:600 11px system-ui,sans-serif;pointer-events:none;backdrop-filter:blur(8px)}
.stage.pause .bg-fx{animation-play-state:paused}
@media (prefers-reduced-motion:reduce){.bg-fx{animation:none!important}}

.stage.mini .wall { inset:23% auto auto 50%; width:calc(28 * var(--v)); height:calc(28 * var(--v)); transform:translateX(-50%); border-radius:14%; outline:1px solid #ffffff23 }
.stage.mini .shade,.stage.mini .refraction { opacity:0 }
.stage.mini .art { object-fit:cover }
.stage.wide .wall { inset:8.2% 8%; border-radius:calc(1.35 * var(--v)); outline:1px solid #ffffff16 }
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
.round,.jump,.dock button { border-radius:100px; background:#282a34e8; box-shadow:inset 0 0 0 1px #fff1,0 2px 14px #0001; }
.round,.dock button { width:clamp(27px,4.8vmin,72px); aspect-ratio:1 }
.transport .play { width:clamp(39px,6.65vmin,98px); background:#e0eaff38 }
.jump,.dock button[data-do=settings] { gap:.48em; width:auto; aspect-ratio:auto; padding:0 1.05em; font-size:clamp(11px,1.5vmin,21px); height:clamp(29px,4vmin,63px) }
.jump { margin-top:1.1vmin }
.jump svg { width:1em; height:1em }
.dock { position:absolute; bottom:13% }
.wide .dock { bottom:9.2% }
.dock button { width:clamp(26px,4.1vmin,60px) }
.v11-bezel {position:absolute;inset:0;width:100%;height:100%;z-index:3;pointer-events:none;
  mask-image:
     linear-gradient(to bottom,#000 0,rgba(0,0,0,.72) 10px,rgba(0,0,0,.22) 29px,rgba(0,0,0,.035) 51px,transparent 85px),
     linear-gradient(to top,#000 0,rgba(0,0,0,.72) 10px,rgba(0,0,0,.22) 29px,rgba(0,0,0,.035) 51px,transparent 85px),
     linear-gradient(to right,#000 0,rgba(0,0,0,.72) 10px,rgba(0,0,0,.22) 29px,rgba(0,0,0,.035) 51px,transparent 85px),
     linear-gradient(to left,#000 0,rgba(0,0,0,.72) 10px,rgba(0,0,0,.22) 29px,rgba(0,0,0,.035) 51px,transparent 85px);}
/* The GPU writes its own feathered alpha; avoid a second fullscreen mask. */
.v11-bezel[data-renderer="webgl"]{mask-image:none;will-change:opacity}
/* Feathered light and softness only. No painted waves, dark lines, or global blur. */
.heat-shimmer{display:none!important}.heat-shimmer {position:absolute;top:0;left:0;width:clamp(150px,25vw,350px);height:78px;z-index:2;pointer-events:none;
  opacity:0;border-radius:50%;mask-image:radial-gradient(ellipse,#000 0%,#000b 25%,transparent 72%);
  -webkit-backdrop-filter:blur(1.75px);backdrop-filter:blur(1.75px)}
.heat-edge {background:radial-gradient(ellipse at center,color-mix(in srgb,var(--heat-colour,#8ebaff) 19%,transparent),transparent 68%);}
.heat-art{width:clamp(230px,46vw,690px);height:clamp(150px,41vh,355px);
  -webkit-backdrop-filter:blur(2.1px);backdrop-filter:blur(2.1px);}
.stage:not(.live) .heat-art{display:none}
.heat-edge[data-heat-quality="light"]{backdrop-filter:none}
.heat-art[data-heat-quality="light"]{width:clamp(185px,34vw,425px);height:clamp(120px,28vh,220px)}
/* Keep the optional soft shimmer visible, but do not blur a live decoded video
   or force expensive backdrop re-sampling on lower-powered GPUs. */
.stage.animated-artwork .heat-shimmer,.stage.light-render .heat-shimmer,.stage[data-render-mode="auto"] .heat-shimmer{
  -webkit-backdrop-filter:none;backdrop-filter:none;will-change:transform,opacity}
.stage.animated-artwork .heat-art,.stage.light-render .heat-art,.stage[data-render-mode="auto"] .heat-art{
  background:radial-gradient(ellipse,color-mix(in srgb,var(--heat-colour,#8ebaff) 10%,transparent),transparent 71%)}

.conversation{z-index:4}
.clock { position:absolute; top:8.8%; left:0; width:100%; text-align:center; text-shadow:0 .06em .3em #0003; opacity:.9; color:#ffffffde }
.day { font-size:calc(2.64 * var(--v)); letter-spacing:-.035em; font-weight:550 }
.time { font-size:calc(14.1 * var(--v)); font-weight:730; line-height:.93; letter-spacing:-.075em; padding-right:.07em; font-variant-numeric:tabular-nums }
.conversation { position:absolute; left:50%; top:48%; transform:translate(-50%,-50%); width:min(calc(57vw + var(--lyric-room,0vw)),calc(92vh + var(--lyric-room,0vw)));
  display:flex; flex-direction:column; gap:calc(2.3 * var(--v)); font-size:clamp(17px,min(2.81vw,4.35vh),84px);
  line-height:1.17; letter-spacing:-.025em; font-weight:510;
}
.bubble { position:relative; max-width:80%; padding:.53em .8em; border-radius:1.19em;
  overflow-wrap:anywhere; color:white; text-align:start;
  transform-origin:90% 88%; flex-shrink:0;
}
.bubble.in { align-self:flex-start; --fill:rgba(19,19,27,.91); transform-origin:10% 88% }
.bubble.out { align-self:flex-end; --fill:var(--blue); --surface:linear-gradient(162deg,#ffffff09,#004cff55),var(--blue) }
.tail { position:absolute; width:.91em; height:.86em; bottom:-.255em; right:.26em; color:var(--blue); fill:currentColor }
.out .tail { color:color-mix(in srgb,var(--blue) 68%,#004cff) }
.in .tail { right:auto; left:.26em; transform:scaleX(-1); color:#24252c }
.phrase { position:relative; z-index:1; white-space:pre-wrap; overflow-wrap:anywhere; unicode-bidi:plaintext; letter-spacing:var(--lyric-letter,-.012em); word-spacing:var(--lyric-word,.028em) }
.current .phrase { font-size:1.18em; font-weight:810; line-height:1.12; overflow-wrap:anywhere }
.current.map .phrase { font-size:1.21em }
.kinetic-word { display:inline-block; max-width:100%; opacity:0; transform-origin:50% 86% }
.kinetic-word.read { opacity:1 }
.word-ink {display:block}
.bubble-skin {position:absolute;inset:0;border-radius:inherit;background:var(--surface,var(--fill));box-shadow:var(--bubble-shadow,0 .12em .54em #080d231c);transform-origin:inherit;pointer-events:none}
.delivered {position:absolute;right:.46em;bottom:-1.26em;font-size:.36em;color:#dce6f2;opacity:.8}
.route-base,.route-run{fill:none;stroke-linecap:round;stroke-linejoin:round;stroke-width:4}
.route-base{stroke:#72adeb;opacity:.33}.route-run{stroke:#bbdcff}
.route-pin{transform-box:fill-box;transform-origin:center;fill:#fc5965;stroke:#ffe7ea;stroke-width:1.6}.route-dot{fill:#effbff}
.map.prior .lyric-route{opacity:.35}.map.prior :is(.route-dot,.route-run){visibility:hidden}
.map[data-map-style="route"] .pin{opacity:0}
.map[data-entrance="bubble"]{align-self:flex-start;transform-origin:12% 80%}
.kinetic-word.hero { color:#e8e0ff; font-weight:930; font-size:1.14em; text-shadow:0 .05em .46em #b48bff55 }
.still .kinetic-word { opacity:1; transform:none }

.map { width:76%; max-width:76%; border-radius:1.03em; overflow:hidden; align-self:flex-end;
  background:linear-gradient(155deg,#ffffff0a,transparent 42%),#11121bea; box-shadow:0 .1em .38em #09091824; position:relative; transform-origin:80% 65% }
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
.stage:not(.light-render) .bubble.current {--bubble-shadow:inset 0 1px 0 #ffffff35,inset 0 -1px 0 #050a2b45,0 .20em .8em #080d2342}
.stage:not(.light-render) .bubble.in.current {--surface:linear-gradient(158deg,#ffffff12,transparent 70%),var(--fill)}
.stage:not(.light-render) .map.current {box-shadow:inset 0 1px 0 #bdddff40,0 .22em .85em #060d274d}
.stage:not(.light-render) .map.current .tile:after {content:"";position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(180deg,#c1dcff24,transparent 55%,#070d2861)}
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
.tools :is(.mix-toggle,.settings-toggle) {width:auto;aspect-ratio:auto;border-radius:24px;padding:0 14px;font-size:13px;font-weight:650}
.stage.clip-exporting .mix-studio{display:none!important}
.mix-studio,.mix-toggle{display:none!important}.mix-studio {position:absolute;z-index:9;right:2.6vw;top:max(62px,10vh);width:min(375px,94vw);max-height:calc(90vh - 60px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;
  background:linear-gradient(155deg,#20273b,#111421 64%);border:1px solid #ffffff29;border-radius:20px;padding:18px;box-shadow:0 18px 60px #0006;font-size:13px;line-height:1.45;color:#dce1ee;overflow-wrap:anywhere}
.mix-studio header,.mix-buttons {display:flex;align-items:center;justify-content:space-between;gap:8px}
.mix-studio header {font-size:21px;color:white;font-weight:700;margin-bottom:6px}
.mix-studio small {display:block;color:#93e6d5;font-size:10px;letter-spacing:.12em;font-weight:700}
.mix-deck {background:#ffffff09;border:1px solid #ffffff14;border-radius:12px;margin:9px 0;padding:11px}
.mix-deck strong,.mix-list span {display:block;color:white;font-size:14px}
.mix-deck span,.mix-status,.mix-list li {color:#b8c4d7}
.mix-studio button,.mix-studio select {width:auto;height:auto;aspect-ratio:auto;border:1px solid #ffffff24;background:#2a3246;border-radius:10px;padding:8px 11px;font-size:13px;color:white}
.mix-studio button:hover {background:#43506a}
.mix-studio button:disabled {opacity:.55;cursor:default}
.mix-studio select {display:block;width:100%;margin:5px 0 10px}
.mix-buttons {margin:12px 0}.mix-buttons button {flex:1}
.mix-studio .mix-open {width:100%;background:#92efd7;color:#092e25;font-weight:700}
.mix-studio .mix-open:hover {background:#b9ffee}
.mix-studio details {margin:9px 0}.mix-studio summary {cursor:pointer;color:#b9d4ff}
.mix-pair {margin-bottom:15px}.mix-native {margin:4px 0 9px}
.mix-list {padding-left:20px}.mix-list li {margin:7px 0}
.seek { position:absolute; display:flex; align-items:center; bottom:3.7%; left:50%; transform:translateX(-50%); width:min(56vw,720px); gap:12px; padding:8px 16px; border-radius:40px; background:#10121bdd; font-size:12px; font-variant-numeric:tabular-nums }
.seek input { flex:1; height:4px; accent-color:white }
.tools,.seek { transition:opacity .32s }
.sleep .tools:not(:focus-within),.sleep .seek:not(:focus-within) { opacity:0; pointer-events:none }
.sleep { cursor:none }
.tools:focus-within,.rail:hover { cursor:auto }
.fallback { position:absolute; left:50%; top:48%; transform:translate(-50%,-50%); display:flex; flex-direction:column; align-items:center; text-align:center; width:max-content; max-width:70%; padding:22px 30px; border-radius:25px; background:#12141fc4; box-shadow:0 15px 65px #02071227 }
.fallback small { color:#d8dcec; font-size:14px; margin-top:14px }
.fallback button { background:#ffffff1f; padding:8px 14px; border-radius:99px; margin-top:14px }
.panel{animation:panelIn .32s cubic-bezier(.2,.9,.25,1)}@keyframes panelIn{from{opacity:0;transform:translateX(40px) scaleX(.72)}to{opacity:1;transform:none}}.panel { position:absolute; top:max(64px,10vh); right:2.6vw; width:min(356px,94vw); max-height:calc(100% - max(72px,11vh)); overflow:auto; z-index:8; color:#fff;
  --panel-tint:linear-gradient(147deg,#282f49ed 0%,#161b2cf5 50%,#101522fa 100%);
  background:var(--panel-tint);
  box-shadow:inset 0 1px 0 #ffffff44,inset 0 0 0 1px #ffffff30,0 15px 48px #0006; border-radius:21px; padding:14px 16px; font-size:14px; scrollbar-width:thin }
.panel header,.panel label,.panel footer { display:flex; align-items:center; justify-content:space-between; gap:10px; min-height:34px }
.panel header { font-size:19px; font-weight:650; letter-spacing:-.03em; margin-bottom:6px }
.panel fieldset { border:0; padding:8px 0; margin:0; border-top:1px solid #fff2 }
.settings-quick {display:grid;gap:2px;margin:0 0 8px}
.panel .settings-quick label {min-height:38px}
.panel label>select {max-width:62%;min-width:0}
.panel label>input[type=checkbox] {flex:none}
.settings-group {border:1px solid #fff2;border-radius:11px;margin:7px 0;padding:0 9px}
.panel .settings-group {background:linear-gradient(138deg,#ffffff0a,#ffffff03);border-color:#ffffff27;box-shadow:inset 0 1px 0 #ffffff12}
.settings-group[open] {padding-bottom:8px}
.settings-sub {border-top:1px solid #fff2;margin-top:5px;padding:0 2px}
.panel summary {cursor:pointer;padding:9px 0;font-weight:650}
.settings-group>summary {min-height:40px}
.panel :is(summary,button,input,select,a):focus-visible {outline:2px solid #92cfff;outline-offset:2px}
.panel .panel-sr {position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.settings-reset {margin-top:7px}
.panel select,.panel button { background:#ffffff19; border-radius:10px; padding:7px 10px; font-size:13px }
.panel select option { color:white; background:#1c2032 }
.panel button:hover { background:#ffffff2b }
.panel input[type=range] { width:41% }
.panel input[type=checkbox] { appearance:none; margin:0; width:34px; height:20px; border-radius:12px; background:#ffffff38; padding:2px; cursor:pointer }
.panel input[type=checkbox]:after { display:block; content:""; width:16px; height:16px; border-radius:50%; background:white; transition:transform .18s }
.panel input:checked { background:var(--blue) }
.panel input:checked:after { transform:translateX(14px) }
.panel small { display:block; font-size:12px; line-height:1.4; color:#dde1f0 }
.panel footer:not(:has(> :not([hidden]))) {display:none}
.panel,.mix-studio {overscroll-behavior:contain;overflow-wrap:anywhere;scroll-padding:10px}
.panel fieldset,.panel label,.panel input,.panel button {min-width:0;max-width:100%}
.panel label {gap:6px}
.panel label:has(output) {flex-wrap:wrap}
.panel label:has(output) input {width:100%;margin:2px 0 10px}
.panel .clip-range input {width:6em}
.panel .clip-range label {flex-wrap:wrap}
.panel .clip-go {background:#d6e7ff;color:#101c31;font-weight:700}
.panel .clip-go:hover {background:#fff}
/* One static glass surface per expanded card, no continuous filtering. */
.panel:not([hidden]) {contain:paint;transform:translateZ(0)}
.panel:not([hidden]) .settings-group {
  border-radius:15px;border-color:#ceeaff40;
  background:linear-gradient(162deg,#ffffff1c,transparent 58%),#ffffff05;
  box-shadow:inset 0 1px 0 #ffffff32;
}
.panel:not([hidden]) .settings-group:is(:hover,:focus-within){border-color:#d9faff88}
.panel:not([hidden]) .settings-group[open] {
  border-color:#a2edffd6;
  background:linear-gradient(125deg,#69e6ff29,transparent 47%,#a096ff26),#263553ed;
  box-shadow:inset 0 1px 0 #ffffff86;
}
.panel:not([hidden]) .settings-group[open]>summary {
  color:#fff;
  background:linear-gradient(105deg,#81ebff35,transparent);
  margin:0 -9px 6px;padding-inline:11px;border-radius:14px 14px 0 0;
}
.panel:not([hidden]) .settings-group[open]>summary::marker {color:#92f5ff}
.panel .art-now {color:#abf5ff;font-weight:650}
.stage.light-render .panel:not([hidden]) .settings-group[open] {background:#293b55;box-shadow:inset 0 1px #dfffff80}
.stage[data-theme=mono] .panel:not([hidden]) .settings-group[open] {background:#393b43;border-color:#fffb}

.panel .settings-sub summary {font-size:13px;color:#cde2ff}
.panel small {margin:4px 0 6px}
.panel .settings-quick {gap:0}
.panel .settings-group>summary {padding:11px 2px}
.panel :is(footer,fieldset) {min-inline-size:0}
.mix-studio :focus-visible {outline:2px solid #92cfff;outline-offset:2px}
.mix-studio .mix-intro {margin:0 0 12px;color:#cbd6e7}
@media(max-width:360px) {
  .tools {gap:5px}
  .tools :is(.mix-toggle,.settings-toggle) {padding:0 8px;font-size:12px}
  .panel,.mix-studio {padding:12px}
  .panel label {flex-wrap:wrap}
  .panel label>select {max-width:100%}
  .panel footer button {white-space:normal}
}
.panel .source { padding:8px 0 3px; color:#c8deff }
.panel footer { flex-wrap:wrap; justify-content:flex-start; gap:6px }
.panel [data-do=close],.panel [data-do=dismiss] { margin-left:auto }
.pause .pin:before,.pause .pin:after { animation-play-state:paused }
.still *, .still *:before,.still *:after { transition:none!important; animation:none!important }
@media(max-aspect-ratio: 5/4) {
  .conversation { width:min(84vw,calc(74vw + var(--lyric-room,0vw))); font-size:clamp(16px,3.7vw,48px) }
  .rail { left:1.45vw; gap:3px }
  .volume { width:25px }
  .clock { top:12% }
  .stage.mini .wall { top:auto; bottom:50%; width:min(45vw,28vh); height:min(45vw,28vh) }
  .time { font-size:min(14vw,12vh) }
  .day { font-size:min(3.7vw,2.6vh) }
}
@media(max-aspect-ratio: 9/10), (max-width:600px) {
  .conversation { width:min(92vw,calc(84vw + var(--lyric-room,0vw))); font-size:clamp(16px,5vw,36px); gap:2vh }
  .bubble { max-width:83% }
  .map { width:85%; max-width:85% }
  .rail { left:50%; top:auto; bottom:13%; transform:translateX(-50%); gap:9px }
  .rail .stack { flex-direction:row; gap:7px }
  .rail .round { width:34px }
  .rail .play { width:41px }
  .rail .volume { display:none }
  .seek { width:88vw }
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
  const tile = (classic=false) => `<div class="tile">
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
          <text x="128" y="32">${classic?"UPPER WEST SIDE":"NORTH QUARTER"}</text><text x="376" y="113">${classic?"UPPER EAST SIDE":"EAST QUARTER"}</text>
          <text x="259" y="92" fill="#b3c8af">${classic?"CENTRAL PARK":"LYRIC MAP"}</text><text x="326" y="72" fill="#9dbcc6" font-size="7" letter-spacing=".65">${classic?"RESERVOIR":"EAST LAKE"}</text>
        </g>
      </g>
      <path transform="rotate(52 565 23)" d="M565 31V15m-4 6 4-6 4 6" fill="none" stroke="#b4c4cd" stroke-width="1.1" opacity=".85"/>
      <text x="565" y="42" text-anchor="middle" fill="#b4c4cd" font-size="7" font-family="system-ui,sans-serif">N</text>
    ${classic?"":`<g class="lyric-route">
      <polyline points="${lyricRoute.map(p=>p.join(",")).join(" ")}" class="route-base"/>
      <polyline points="${lyricRoute.map(p=>p.join(",")).join(" ")}" pathLength="1000" stroke-dasharray="1000 1000" stroke-dashoffset="1000" class="route-run"/>
      <circle cx="474" cy="42" r="7" class="route-pin"/><circle cx="112" cy="91" r="4" class="route-dot"/>
    </g>`}</svg><div class="pin"></div><div class="mapname">${icon("map")} ${classic?"NYC":"LYRIC MAP"}</div></div>`;

  const monoCss = `
.stage[data-theme=mono] {--blue:#62636a;--ice:#eeece5;color:#faf8f1;background:#0c0d10}
.stage[data-theme=mono] .wall {background:#111216}
.stage[data-theme=mono].live .shade {background:rgba(12,12,12,var(--shade,.23))}
.stage[data-theme=mono] .bubble.in {--fill:rgba(26,27,31,.97);--bubble-shadow:0 .5em 1.75em #0005,inset 0 0 0 1px #ffffff14}
.stage[data-theme=mono] .bubble.out {--fill:#515259;--surface:linear-gradient(153deg,#666870,#474950);--bubble-shadow:0 .5em 1.75em #0006,inset 0 0 0 1px #ffffff24}
.stage[data-theme=mono] .out .tail {color:#4c4e55}
.stage[data-theme=mono] .kinetic-word.hero {color:#f4efe5;text-shadow:0 .05em .46em #efebdb55}
.stage[data-theme=mono] .tile svg {filter:grayscale(1) contrast(1.15)}
.stage[data-theme=mono] .map {background:#212226}
.stage[data-theme=mono] .pin {background:#d4d2c9}
.stage[data-theme=mono] .panel {--panel-tint:linear-gradient(150deg,#383a41ed,#1d1f24fa)}
.stage[data-theme=mono].light-render .panel {--panel-tint:#22242a}
@media(prefers-contrast:more){.stage .panel,.stage[data-theme=mono] .panel{background:#11131d}}
@media(forced-colors:active){
  .stage .panel,.stage[data-theme=mono] .panel{background:Canvas;color:CanvasText;box-shadow:none;border:1px solid CanvasText}
  .panel :is(button,select){border:1px solid ButtonText}
  .panel :is(summary,button,input,select,a):focus-visible{outline-color:Highlight}
  .panel input[type=checkbox]{appearance:auto;width:20px;height:20px;padding:0}
  .panel input[type=checkbox]:after{display:none}
}
.stage[data-theme=mono] :is(button,input,select):focus-visible {outline-color:#e9e6e0}
`;
  const ui = `<style>${css}${monoCss}</style>
    <div class="stage" role="dialog" aria-modal="true" aria-label="SpicyGlow" tabindex="-1">
      <div class="shell">
        <div class="wall">
          <img class="art" alt="" draggable="false"><video class="cover-video" muted playsinline loop aria-hidden="true" hidden></video><canvas class="cover-video canvas-visual canvas-mirror" width="1" height="1" aria-hidden="true" hidden></canvas><video class="cover-video canvas-visual m8-art" muted playsinline loop aria-hidden="true" hidden></video><video class="cover-video vibe-art" muted playsinline loop aria-hidden="true" hidden></video><video class="cover-video canvas-visual local-art" muted playsinline loop aria-hidden="true" hidden></video><div class="colour-mesh" aria-hidden="true"></div><div class="shade"></div>
          <div class="traffic"><button data-do="close" title="Close" aria-label="Close"></button>
            <button data-do="mini" title="Small cover" aria-label="Small cover"></button>
            <button data-do="lyrics" title="Show lyrics" aria-label="Show lyrics"></button></div>
        </div>
        <div class="deck"><div class="title" dir="auto"></div><div class="artist" dir="auto"></div>
          <div class="transport">${btn("replay","Back 10 seconds")}${transport()}${btn("forward","Forward 10 seconds")}</div>
          <button class="jump" data-do="lyrics">${icon("lyrics")} Lyrics</button>
        </div>
        <div class="dock">${btn("album","Expand or shrink cover")}${btn("clock","Toggle clock")}
          <button data-do="settings">Settings</button>${btn("chat","Chat and maps")}${btn("map","Maps only")}${btn("screen","Fullscreen")}</div>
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

      <div class="clip-saved-toast" role="status"></div>
      <div class="heat-shimmer heat-edge" aria-hidden="true" hidden></div><div class="heat-shimmer heat-art" aria-hidden="true" hidden></div><canvas class="v11-bezel" aria-hidden="true" hidden></canvas>
      <aside class="mix-studio" aria-label="Mix Studio" hidden>
        <header>Mix Studio <button data-do="mix-close" aria-label="Close Mix Studio">×</button></header>
        <p class="mix-intro">Compare songs here. Only you can change the playlist in Spotify.</p>
        <div class="mix-playlist"></div>
        <div class="mix-deck"><small>NOW PLAYING</small><strong class="mix-current"></strong><span class="mix-a"></span></div>
        <div class="mix-deck"><small>UP NEXT</small><strong class="mix-next"></strong><span class="mix-b"></span></div>
        <div class="mix-pair"></div>
<small>SPOTIFY PREMIUM</small>
        <p class="mix-native"></p>
        <button class="mix-open" data-do="mix-open">Open playlist in Spotify</button>
        <details><summary>Mix &amp; Smart Reorder in Spotify</summary><p>Open your own playlist and choose <b>Mix</b> for automatic transitions. For song order, try <b>Edit → Smart Reorder</b> if available. To fine-tune a transition, select the row between songs while online.</p></details>
        <div class="mix-buttons"><button data-do="mix-refresh">Refresh</button><button data-do="mix-load">Load songs</button></div>
        <p class="mix-status" role="status"></p>
        <section class="mix-plan" hidden>
          <label>First song<select class="mix-start"></select></label>
          <label>Compare with<select class="mix-compare"></select></label>
          <p class="mix-match"></p>
          <b>Suggested songs after the first</b><ol class="mix-list"></ol>
        </section>
      </aside>
      <div class="tools"><button class="mix-toggle" data-do="mix" aria-expanded="false">Mix Studio</button><button class="settings-toggle" data-do="settings" aria-expanded="false" title="Settings (S)">Settings</button>${btn("screen","Toggle fullscreen (F)")}${btn("close","Exit SpicyGlow (Esc)")}</div><div class="fps-badge" aria-hidden="true">-- FPS</div>
      <aside class="panel" aria-label="Settings" hidden>
        <header><span>SpicyGlow <small>v1.5.24</small></span> ${btn("dismiss","Close settings","close")}</header>
        <section class="settings-quick" aria-label="Quick settings">
          <label>Theme<select data-opt="theme"><option value="original">Original</option><option value="mono">Silver Mono</option></select></label>
          <label>Lyric layout<select data-opt="mode"><option value="mixed">Chat &amp; maps</option><option value="chat">Chat only</option><option value="map">Maps only</option></select></label>
          ${check("neonEnabled","Glow around edges")}
          ${check("timeline","Show progress bar")}
        </section>
          <details name="spicy-options" class="settings-group lyric-group"><summary>Lyrics &amp; timing</summary>
            
          ${check("lyricMotion","Show words one by one")}
          ${check("karaoke","Highlight synced words")}
          <small>Uses supplied word or syllable timing. Shows marked backing vocals in TTML.</small>
            <label>Lyric width <output class="width-value"></output><input type="range" min="85" max="175" step="1" aria-label="Lyric width" data-opt="lyricWidth"></label>
            <label>Lyric timing <output class="sync-value"></output><input aria-label="Lyric timing" type="range" min="-2500" max="2500" step="50" data-opt="offset"></label>
            <small>Move left for later lyrics or right for earlier. Save timing and width below.</small>
            <footer><button type="button" data-do="save-song-lyrics">Save for this song</button>
              <button type="button" data-do="default-lyrics">Use as my default</button>
              <button type="button" data-do="clear-song-lyrics" hidden>Use default for this song</button></footer>
            <small class="song-lyrics-status" role="status"></small>
            <details class="settings-sub lyric-files"><summary>Find or import lyrics</summary>
          ${check("fileOnly","Use local lyrics only")}
          <small>Skip online lyric searches. Open a file for each song.</small>
          ${check("lrclib","Look up missing lyrics on LRCLIB")}
          <small>When enabled, sends title, artist, album and duration to lrclib.net for online tracks.</small>
          <small class="source" role="status"></small>
          <footer><button data-do="import">Open lyrics file</button><button data-do="reload">Reload lyrics</button></footer>
          <small>Choose a timed .lrc, .elrc, .ttml or .txt file. Recent lyrics stay in memory until you close SpicyGlow.</small>
          <input class="file" type="file" accept=".lrc,.elrc,.ttml,.txt" hidden>
        </details>
          </details>
          <details name="spicy-options" class="settings-group"><summary>Cover art</summary>
            <small class="art-now" role="status"></small>
            <label>Background<select data-opt="artSource"><option value="spotify">Video if available</option><option value="photo">Still image</option><option value="vibe">Vibe video (auto)</option></select></label><div><button data-do="vibe-prev" type="button">‹ Previous video</button><button data-do="vibe-next" type="button">Next video ›</button></div>
          <label class="canvas-frame-control">Video fit<select data-opt="canvasFrame"><option value="top">Keep top</option><option value="fill">Fill screen</option><option value="full">Full video + colour</option><option value="fit">Fit whole video</option><option value="trim">Crop edges</option></select></label>
          <label class="canvas-frame-detail">Extra zoom <output class="canvas-zoom-value"></output><input type="range" aria-label="Canvas extra zoom" min="0" max="100" data-opt="canvasZoom"></label>
          <label class="canvas-frame-detail">Move sideways<input type="range" aria-label="Canvas horizontal framing" min="0" max="100" data-opt="canvasX"></label>
          <label class="canvas-frame-detail">Move up or down<input type="range" aria-label="Canvas vertical framing" min="0" max="100" data-opt="canvasY"></label>
            <label>Darken cover<input type="range" min="0" max="85" data-opt="shade"></label>
          ${check("mesh","Drifting cover colours")}
          <small>Blend a soft colour mesh over the cover. Pauses with playback.</small>
          ${check("intro","Fade in the cover")}${check("coverMotion","Gently move the cover")}${check("innerReflection","Show soft reflections")}
          <details class="settings-sub"><summary>Cover videos &amp; privacy</summary>
            <fieldset><small class="cover-status" role="status"></small><small>For Canvas, enable it in Spotify’s Display settings and open Spotify’s Now Playing panel before opening SpicyGlow.</small></fieldset>
        <fieldset class="m8-settings">${check("m8Fallback","Try Apple Music before Spotify")}<small>When on, Apple and M8TEC receive artist and album names or a public album link to find a matching video. Spotify Canvas is the backup.</small>${check("communityArt","Try community animated covers")}<small>When on, a built-in community list (vivimusicanvas.mkmdevilmi.workers.dev) is checked on this PC for an exact song match; only the video file is fetched from that host or Apple. No song names are sent.</small><small class="m8-status" role="status"></small></fieldset>
          <fieldset><label>Saved cover video<button class="local-add" type="button">Add MP4</button><button class="local-remove" type="button" hidden>Remove</button></label>
          <input type="file" class="local-file" accept=".mp4,video/mp4" hidden><small>Your MP4 stays on this PC and plays first for this album.</small><small class="local-status" role="status"></small></fieldset>
          </details>
          </details>
        <details name="spicy-options" class="settings-group"><summary>Glow colour &amp; speed</summary>
          <label>Neon colour<select data-opt="bezelAccent"><option value="art">Album colour</option><option value="ice">Ice violet</option><option value="custom">Custom colour</option><option value="mix">Two-colour mix</option></select></label>
          <label class="v11-pair" hidden>Colour pair<select data-opt="neonPair"><option value="custom">Custom pair</option><option value="aurora">Aurora</option><option value="candy">Candy</option><option value="sunset">Sunset</option></select></label>
          <label class="v11-a" hidden>First colour<input type="color" data-opt="neonA"></label><label class="v11-b" hidden>Second colour<input type="color" data-opt="neonB"></label>
            <label>Neon speed<select data-opt="neon"><option value="normal">Normal</option><option value="strong">Fast</option><option value="ultra">Very fast</option></select></label>

          <label>Brightness<input type="range" min="0" max="100" data-opt="glow"></label>
          
          <small>Turn on edge glow above to see these changes. Custom colours need the Original theme.</small>
        </details>
        <details name="spicy-options" class="settings-group"><summary>Export a clip</summary>
          <fieldset class="clip-range"><legend class="panel-sr">Clip export</legend>
            <small>1. Set the start and end in minutes and seconds.</small>
            <label>Start <input class="clip-start" aria-label="Clip start" value="0:00" inputmode="decimal"><button type="button" aria-label="Use current time as start" class="clip-mark-in">Use now</button></label>
            <label>End <input class="clip-end" aria-label="Clip end" value="0:12" inputmode="decimal"><button type="button" aria-label="Use current time as end" class="clip-mark-out">Use now</button></label>
            <label>Size <select class="clip-size" aria-label="Clip size"><option value="2160-vertical" selected>2K/4K · Portrait</option><option value="1080-vertical">1080p · Portrait</option><option value="720-vertical">720p · Portrait (lighter)</option><option value="2160-vertical">4K · Portrait</option><option value="1080-desktop">1080p · Landscape</option><option value="2160-desktop">4K · Landscape</option></select></label>
            <small>2. Start recording and choose the Spotify window when asked. Press Esc to cancel.</small>
            <footer><button type="button" class="clip-disconnect" hidden>Stop window sharing</button></footer>
            <small class="clip-sharing" role="status">Window sharing is off.</small>
            <footer><button type="button" class="clip-go">Start recording</button> <button class="clip-save" type="button" hidden>Save clip</button> <button class="clip-retry" type="button" hidden>Retry MP4</button><a class="clip-download" aria-hidden="true" tabindex="-1" hidden></a></footer>
            <small class="clip-folder-name">Save to: default Downloads</small>
            <details class="settings-sub"><summary>Quality, format &amp; save folder</summary>
            <small class="clip-phone-note">For smoother phone clips, try 720p at 60 FPS. Slow recordings fall back to 1080p at 30 FPS.</small>
            <footer><button type="button" class="clip-fast">720p / 60 FPS</button></footer>
            <footer><button type="button" class="clip-folder">Save automatically</button></footer>
            <small class="clip-folder-help">Choose Downloads once. Every finished clip saves there automatically.</small>

              <label>Frame rate <select class="clip-fps" aria-label="Clip frame rate"><option value="30">30 FPS (recommended)</option><option value="45">45 FPS</option><option value="60">60 FPS</option></select></label>
            <label>Format <select class="clip-format" aria-label="Clip format"><option value="phone">MP4 for phones</option><option value="auto">Original recording</option><option value="mp4">Direct MP4 if available</option><option value="webm">WebM</option></select></label>
              <small>For 4K, choose a format other than MP4 for phones.</small>
              <footer><button type="button" class="clip-custom-folder">Change save folder</button><button type="button" class="clip-default-folder" hidden>Reset download location</button></footer>
            </details>
            <small class="clip-status" role="status"></small>
            <small class="clip-quality-note" hidden></small>
            <video class="clip-encoded-preview" aria-label="Encoded clip preview" controls playsinline preload="metadata" hidden></video>
          </fieldset>
        </details>
        <details name="spicy-options" class="settings-group advanced"><summary>Advanced</summary>
          <small>Display and performance</small>
            <label>Performance<select data-opt="renderMode"><option value="auto">Auto</option><option value="full">Full quality</option><option value="light">Light</option></select></label>
          <small>Leave Auto on, or try Light if playback stutters.</small>
          <details class="settings-sub"><summary>Playback details</summary><small class="render-mode-note"></small></details>
          ${check("reduce","Reduce motion")}
            ${check("clock","Time and date")}${check("rail","Side controls")}
          <footer class="settings-reset"><button type="button" data-do="reset-prompt">Reset settings…</button></footer>
          <div class="settings-reset-confirm" hidden><small>Restore settings to their defaults?</small>
            <footer><button type="button" data-do="reset">Restore defaults</button><button type="button" data-do="reset-cancel">Cancel</button></footer>
          </div>
        </details>
        <footer><button data-do="album">Cover view</button><button data-do="lyrics">Lyric view</button><button data-do="close">Exit SpicyGlow</button></footer>
      </aside>
      <div class="clip-marker" hidden aria-hidden="true"></div><div class="clip-cadence" hidden aria-hidden="true"></div>
    </div>`;


  function mount(S) {
    const P = S.Player;
    const host = document.createElement("div");
    host.id = "spicy-glow";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = ui; // Only static extension markup. All track data uses textContent.
    const $ = s => root.querySelector(s), all = s => [...root.querySelectorAll(s)];
    const stage = $(".stage"), panel = $(".panel"), wall = $(".wall");
    const thread=$(".conversation"), bezel=makeV11Bezel($(".v11-bezel"),S,opts,(colour,anchors)=>{
      if(!colour)wall.style.removeProperty("--album-fill");
      else wall.style.setProperty("--album-fill","rgb("+colour.map(c=>Math.round(clamp(c,0,255))).join(",")+")");
      for(const [i,side] of ["left","right"].entries()){
        const patch=anchors?.[i];
        if(!patch){wall.style.removeProperty("--reflect-"+side);wall.style.removeProperty("--reflect-y-"+side);continue;}
        wall.style.setProperty("--reflect-"+side,"rgb("+patch.colour.join(",")+")");
        wall.style.setProperty("--reflect-y-"+side,patch.y.toFixed(1)+"%");
      }
    },$(".heat-edge"),$(".heat-art"));
    const coverVideo=$("video.cover-video"), coverStatus=$(".cover-status"), altStatus=$(".m8-status");
    let nativeState="off", altState="off", altProvider="", localReady=false;
    const coverVisuals=all(".wall .art,.wall .cover-video");
    function reportArt(){
      const text=opts.artSource==="vibe"?"Vibe video":localReady?"Saved video on this PC":altState==="ready"?(altProvider==="Community"?"Community animated cover":"Apple Music animated cover"):nativeState==="ready"?"Spotify Canvas":"Still cover";
      const target=$(".art-now");
      if(target.textContent!==text)target.textContent=text;
    }
    const showArt=()=>{
      if(!panel.hidden)reportArt();
      const ready=nativeState==="ready"||altState==="ready"||localReady;
      wall.classList.toggle("playing-cover",ready);
      stage.classList.toggle("animated-artwork",ready);
    };
    const m8Module=mountAlbumMotion($(".m8-art"),(state,provider)=>{
      altState=state==="compat-ready"?"ready":state;altProvider=provider||altProvider;showArt();
      const label=provider==="M8TEC"?"Apple Music":provider==="Community"?"Community list":provider;
      altStatus.textContent=({off:"",waiting:"Waiting for Spotify Canvas…",search:`Checking ${label} for this album…`,converting:"Preparing a compatible WebM on this PC…","using-canvas":"Keeping Spotify Canvas to avoid background conversion","compat-error":`${label||"Animated cover"} video could not play or convert · showing other artwork`,"compat-ready":`Animated album cover · ${label} (WebM)`,loading:`Loading animated album cover · ${label}`,ready:`Animated album cover · ${label}`,none:"No exact animated cover for this album",error:`${label||"Animated cover"} unavailable · using Spotify artwork`})[state]||"";
    },compatibleAppleArtwork,()=>opts.renderMode==="full"||nativeState!=="ready");
    const localModule=mountLocalArtwork($(".local-art"),(state,ready)=>{
      localReady=ready;showArt();
      $(".local-status").textContent=({off:"Play a Spotify track to save a cover.",checking:"Checking saved cover…",none:"No video saved for this album.",saved:"Cover saved for this album.",loading:"Starting saved cover…",ready:"Animated album cover · Saved on this PC",error:"This saved MP4 did not play. Showing other artwork.",storage:"Spotify's local storage could not be opened."})[state]||"";
      $(".local-remove").hidden=!["saved","loading","ready","error"].includes(state);
      $(".local-add").disabled=state==="off"||state==="storage";
    },()=>{if(active)wakeFrame();});
    const coverPreview=window.SpicyCoverMotionPreview?.mount(coverVideo);
    const coverModule=coverPreview || mountNativeCanvas($(".canvas-mirror"),state=>{
      nativeState=state;showArt();
      coverStatus.textContent=({unavailable:"Open Spotify’s Now Playing panel · showing artwork",panel:"Now Playing panel found, but no compatible Canvas video is exposed · showing artwork",loading:"Waiting for Canvas motion…",recovering:"Restarting the public Spotify Canvas video…",stalled:"Canvas stopped moving in Spotify · showing artwork",
        ready:"Spotify Canvas playing",off:"Showing original artwork"})[state];
    },document,()=>P.data?.item?.uri||"",coverVideo,()=>activeLight?"light":opts.renderMode);
    coverVideo.classList.add("canvas-visual");
    const previouslyFocused = document.activeElement;
    document.body.appendChild(host);
    stage.focus({ preventScroll: true });
    const life = new AbortController();
    const listen = (el, name, fn, capture = false) => el.addEventListener(name, fn, { capture, signal: life.signal });
    let pendingLocalAlbum="";
    listen($(".local-add"),"click",()=>{
      pendingLocalAlbum=localAlbumKey(P.data?.item);
      if(pendingLocalAlbum)$(".local-file").click();
    });
    listen($(".local-file"),"change",async event=>{
      const input=event.target,file=input.files?.[0],album=pendingLocalAlbum;
      input.value="";pendingLocalAlbum="";
      if(!file||!album)return;
      if(album!==localAlbumKey(P.data?.item)){$(".local-status").textContent="Album changed. Open the picker again.";return;}
      try{await localModule.save(album,file);if(active){videoStep();wakeFrame();}}catch(error){$(".local-status").textContent=error.message||"Could not save this cover.";}
    });
    listen($(".local-remove"),"click",async()=>{
      try{await localModule.remove(localAlbumKey(P.data?.item));if(active){videoStep();wakeFrame();}}catch{$(".local-status").textContent="Could not remove this cover.";}
    });
    const get = (name, fallback = 0) => {
      try { return P[name]?.() ?? fallback; } catch { return fallback; }
    };
    const msNow = () => Math.max(0, Number(get("getProgress")) || 0);
    const total = () => Number(get("getDuration")) || Number(P.data?.item?.metadata?.duration) || 0;
    const format = ms => Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");
    const playing = () => !!get("isPlaying", false);
    let clipURL="",clipBlob=null,saveFolder=null,folderGeneration=0,clipToastTimer,folderWriteQueue=Promise.resolve();
    const clipStatus=$(".clip-status"),clipDownload=$(".clip-download"),
      clipPreview=$(".clip-encoded-preview"),clipQuality=$(".clip-quality-note"),
      clipSave=$(".clip-save"),clipRetry=$(".clip-retry");
    let filePickerFailed=false,folderAccessLost=false;
    const clipFolderSetup=$(".clip-folder"),clipFolderHelp=$(".clip-folder-help");
    const clipToast=$(".clip-saved-toast");
    const folderSettings=clipFolderPreference();
    const confirmedSave=(name,folder="")=>{
      const message="Saved "+(folder?"to "+folder+": ":"")+name;
      clipStatus.textContent=clipToast.textContent=message;
      clearTimeout(clipToastTimer);
      clipToastTimer=setTimeout(()=>{clipToast.textContent="";},5500);
    };
    const writeClipFile=async(file,blob)=>{
      const writer=await file.createWritable();
      try{await writer.write(blob);await writer.close();}catch(error){try{await writer.abort();}catch{}throw error;}
      if((await file.getFile()).size!==blob.size)throw Error("Saved file has the wrong size.");
    };
    const saveClipToFolder=(dir,name,blob,checkPermission)=>{
      const job=folderWriteQueue.then(async()=>{
        if(checkPermission&&await dir.queryPermission({mode:"readwrite"})!=="granted")throw Error("Folder permission is not active.");
        await writeClipFile(await dir.getFileHandle(name,{create:true}),blob);
        confirmedSave(name,dir.name);
      });
      folderWriteQueue=job.catch(()=>{});
      return job;
    };
    const updateFolder=()=>{
      const canChoose=typeof window.showDirectoryPicker==="function";
      $(".clip-folder-name").textContent=saveFolder&&!folderAccessLost?"Save to: "+saveFolder.name:"Save to: default Downloads";
      $(".clip-default-folder").hidden=!saveFolder;
      $(".clip-custom-folder").hidden=!canChoose;
      clipFolderSetup.hidden=!canChoose||!!saveFolder&&!folderAccessLost;
      clipFolderHelp.hidden=clipFolderSetup.hidden;
      clipFolderHelp.textContent=folderAccessLost?"Choose Downloads again to restore automatic saving.":"Choose Downloads once for automatic saving and a Saved confirmation.";
    };
    updateFolder();
    folderSettings.get().then(handle=>{if(!folderGeneration&&handle){saveFolder=handle;updateFolder();}}).catch(()=>{});
    const clipGo=$(".clip-go");
    function labelCapture(){
      clipGo.textContent=clipShare.live()&&document.fullscreenElement!==host?"Fullscreen & capture":"Start recording";
    }
    const clipShare=makeClipShare(options=>navigator.mediaDevices.getDisplayMedia(options),state=>{
      $(".clip-disconnect").hidden=state!=="connected";
      $(".clip-sharing").textContent=({off:"Window sharing is off.",connecting:"Choose the Spotify window in the share picker.",connected:"Spotify window connected. Reused while SpicyGlow is open."})[state];
      labelCapture();
    });
    listen(document,"fullscreenchange",labelCapture);
    listen($(".clip-disconnect"),"click",()=>{clipRecorder.abort();clipShare.disconnect();clipStatus.textContent="Window sharing stopped.";});
    const chooseClipFolder=async()=>{
      if(typeof window.showDirectoryPicker!=="function"){
        clipStatus.textContent="This Spotify build cannot select a folder here. Downloads use the app’s download settings.";return;
      }
      try{
        const dir=await window.showDirectoryPicker({id:"spicyglow-clips",mode:"readwrite",startIn:"downloads"});
        folderGeneration++;saveFolder=dir;folderAccessLost=false;updateFolder();
        folderSettings.set(dir).catch(()=>{});
        const blob=clipBlob,name=clipDownload.download;
        if(!blob){clipStatus.textContent="Future clips will save directly to "+dir.name+" while access is granted.";return;}
        try{await saveClipToFolder(dir,name,blob,false);}
        catch(error){folderAccessLost=true;updateFolder();clipStatus.textContent="Could not save to "+dir.name+". Click Save clip to retry.";}
      }catch(error){if(error?.name!=="AbortError")clipStatus.textContent="Could not open the folder picker. Normal downloads are still available.";}
    };
    listen(clipFolderSetup,"click",chooseClipFolder);
    listen($(".clip-custom-folder"),"click",chooseClipFolder);
    listen($(".clip-default-folder"),"click",()=>{folderGeneration++;saveFolder=null;folderAccessLost=false;updateFolder();folderSettings.set(null).catch(()=>{});});
    const currentID=()=>P.data?.item?.uri||"";
    function clearClip(){
      clipPreview.pause();clipPreview.removeAttribute("src");clipPreview.hidden=true;
      clipQuality.textContent="";clipQuality.hidden=true;
      if(clipURL)URL.revokeObjectURL(clipURL);
      clipURL="";clipBlob=null;clipSave.hidden=true;clipDownload.removeAttribute("href");
    }
    const clipRecorder=makeClipRecorder({
      stage,host,marker:$(".clip-marker"),cadenceMarker:$(".clip-cadence"),share:clipShare,windowID:currentID,currentTrack:currentID,progress:msNow,playing,seek,
      toggle:()=>P.togglePlay(),status:text=>{clipStatus.textContent=text;},showRetry:available=>{clipRetry.hidden=!available;},
      enter:portrait=>{
        settings(false);stopIntro();view("live");
        host.dataset.clip="on";stage.classList.add("clip-exporting");stage.classList.toggle("clip-mobile",portrait);resize();
      },
      leave:()=>{
        delete host.dataset.clip;stage.classList.remove("clip-exporting","clip-mobile");
        if(active){
          resize();settings(true);
          clipGo.closest("details").open=true;
          clipGo.scrollIntoView({block:"center"});
        }
      },
      onDone:async(blob,start,end,quality,fps,detail,trackTitle)=>{
        clearClip();clipBlob=blob;clipURL=URL.createObjectURL(blob);
        clipSave.hidden=false;
        clipPreview.src=clipURL;clipPreview.hidden=false;
        clipQuality.textContent="Export preview. "+detail;clipQuality.hidden=false;
        const title=String(trackTitle||"SpicyGlow").replace(/[^\p{L}\p{N}_ -]/gu,"").trim().slice(0,60)||"SpicyGlow";
        const ext=blob.type.includes("mp4")?"mp4":"webm";
        const stamp=new Date().toISOString().replace(/[^0-9]/g,"");
        const name=`${title}-${quality}-${Math.floor(start/1000)}-${Math.round(end/1000)}-${stamp}.${ext}`;
        clipDownload.download=name;clipDownload.href=clipURL;
        const chosen=saveFolder;
        if(chosen){
          try{
            await saveClipToFolder(chosen,name,blob,true);
            if(chosen===saveFolder){folderAccessLost=false;updateFolder();}
            return;
          }catch{if(chosen===saveFolder){folderAccessLost=true;updateFolder();}}
        }
        requestClipDownload(chosen?"Could not autosave. ":"");
      }
    });
    function requestClipDownload(prefix=""){
      try{clipDownload.click();}catch{}
      clipStatus.textContent=prefix+"Download requested. If it doesn’t appear in Downloads, click Save clip.";
    }
    listen(clipRetry,"click",()=>clipRecorder.retry());
    listen(clipSave,"click",async()=>{
      const blob=clipBlob,name=clipDownload.download;
      if(!blob)return;
      if(filePickerFailed||typeof window.showSaveFilePicker!=="function"){requestClipDownload();return;}
      try{
        const mp4=blob.type.includes("mp4");
        const file=await window.showSaveFilePicker({id:"spicyglow-export",startIn:"downloads",suggestedName:name,
          types:[{description:mp4?"MP4 video":"WebM video",accept:{[mp4?"video/mp4":"video/webm"]:[mp4?".mp4":".webm"]}}]});
        await writeClipFile(file,blob);
        confirmedSave(file.name);
      }catch(error){
        if(error?.name!=="AbortError"){
          filePickerFailed=true;
          clipStatus.textContent="Could not save through the file picker. Click Save clip again to download instead.";
        }
      }
    });
    listen($(".clip-fast"),"click",()=>{
      $(".clip-format").value="phone";$(".clip-size").value="720-vertical";$(".clip-fps").value="60";
      updateClipFormat();clipStatus.textContent="720p at 60 FPS selected.";
    });
    const updateClipFormat=()=>{
      const phone=$(".clip-format").value==="phone";
      $(".clip-phone-note").hidden=!phone;
      for(const option of $(".clip-size").options)option.disabled=phone&&option.value.startsWith("2160");
      if(phone&&$(".clip-size").value.startsWith("2160"))$(".clip-size").value=phoneClipSettings($(".clip-size").value).quality;
    };
    updateClipFormat();
    listen($(".clip-format"),"change",updateClipFormat);
    listen(clipPreview,"error",()=>{
      if(clipURL&&!clipPreview.hidden){
        clipPreview.hidden=true;
        clipQuality.textContent+=" This Spotify build cannot preview the saved codec. Open the downloaded file on your phone or in a media player.";
      }
    });
    function clipMark(input){const t=msNow();$(input).value=format(t)+"."+String(Math.round(t)%1000).padStart(3,"0");}
    listen($(".clip-mark-in"),"click",()=>clipMark(".clip-start"));
    listen($(".clip-mark-out"),"click",()=>clipMark(".clip-end"));
    listen(clipGo,"click",async()=>{
      if(clipRecorder.busy||clipGo.disabled)return;
      const quality=$(".clip-size").value, initialTrack=currentID();
      let capture;
      try{
        if(!initialTrack)throw Error("Play a Spotify song first.");
        const [start,end]=clipBounds(clipTime($(".clip-start").value),clipTime($(".clip-end").value),total(),quality);
        capture={start,end,quality,fps:clipFPS(Number($(".clip-fps").value)),format:$(".clip-format").value,title:P.data?.item?.metadata?.title};
      }catch(error){clipStatus.textContent=error.message;return;}
      clipGo.disabled=true;
      try{
        if(!clipShare.live()){
          if(typeof navigator.mediaDevices?.getDisplayMedia!=="function")throw Error("This Spotify build does not offer window sharing.");
          await clipShare.connect();
          if(!active)return;
          if(document.fullscreenElement!==host){
            clipStatus.textContent="Spotify is connected. Click Fullscreen & capture to start. No need to share again.";
            return;
          }
        }else if(document.fullscreenElement!==host&&!(await enterFullscreen())){
          clipStatus.textContent="Fullscreen could not open. Maximize Spotify and try Fullscreen & capture again.";
          return;
        }
        if(!active)return;
        if(currentID()!==initialTrack)throw Error("Song changed. Set a range for the new song.");
        await clipRecorder.save(capture);
      }catch(error){if(active)clipStatus.textContent=error?.name==="NotAllowedError"?"Window sharing was cancelled or unavailable.":error.message;}
      finally{if(active){clipGo.disabled=false;labelCapture();}}
    });
    let active = true, mode = "", track = "";
    let lyricDraft=null, effectiveLyricOffset=opts.offset;

    const vibeVideos=[
      {vibe:"rainy night",url:"https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4"},
      {vibe:"neon street",url:"https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4"},
      {vibe:"ocean",url:"https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4"},
      {vibe:"city",url:"https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4"},
      {vibe:"space",url:"https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4"}
    ];
    function vibeForTrack(id){let h=0;for(const c of String(id||""))h=(h*31+c.charCodeAt(0))>>>0;return vibeVideos[h%vibeVideos.length].url;}
    const activeLyricPrefs=()=>{const base=lyricDraft??songLyrics.get(track)??lyricPrefs(opts.offset,opts.lyricWidth);return lyricPrefs(base.offset,opts.lyricWidth);};
    function updateLyricTools(message){
      const trackSupported=!!songLyricKey(track), saved=!!songLyrics.get(track);
      $('[data-do="save-song-lyrics"]').disabled=!trackSupported;
      $('[data-do="clear-song-lyrics"]').hidden=!saved;
      $(".song-lyrics-status").textContent=message||(lyricDraft?"Unsaved preview for this song.":saved?"Custom timing and width saved for this song.":trackSupported?"Using default timing and width.":"Play a Spotify song to save its settings.");
    }
    let serial = 0, lookup, lines = [];
    let cursor = -2, kineticNodes = [], kineticSeen = 0, sceneMotion=null, lastMs = -1, lastFrame = -Infinity, lastPoll = -Infinity;
    let lastClock = "", lastPlaying, lastMute, frame, idleFrame, playhead = 0, delay1, delay2, idle;
    let source = "", pendingFileTrack = "", dragging = false;
    const motionClock=makeMotionPlayhead();
    let motionTrack="", motionDuration=0, lastClockSample=-Infinity, resetMotionClock=true;
    const budget={light:false,elapsed:0,frames:0,misses:0,bad:0,good:0};
    let lastRefresh=NaN, activeLight=false, cadenceAt=NaN,cadenceFrames=0,uiCadence=0;
    const renderModeNote=$(".render-mode-note");
    function reportPerformance(){
      const description=opts.renderMode==="auto"?
        ("Auto · "+(activeLight?"Light":"Balanced")):(activeLight?"Light":"Full");
      const renderer=$(".v11-bezel")?.dataset.renderer==="webgl"?"GPU":"2D fallback";
      const video=coverVisuals.find(el=>!el.hidden&&el.tagName==="VIDEO")||
        (nativeState==="ready"?coverModule.source?.():null);
      let quality;
      try{quality=video?.getVideoPlaybackQuality?.();}catch{}
      const drops=quality?" · Video drops "+quality.droppedVideoFrames+"/"+quality.totalVideoFrames:"";
      const label=description+" · "+renderer+(uiCadence?" · UI ~"+uiCadence+" fps":"")+drops;
      if(renderModeNote.textContent!==label)renderModeNote.textContent=label;
    }
    function setPerformance(light) {
      activeLight=light;
      stage.dataset.renderMode=opts.renderMode;
      stage.classList.toggle("light-render",light);
      reportPerformance();
    }
    function resetSampling() {
      lastRefresh=NaN;budget.elapsed=0;budget.frames=0;budget.misses=0;budget.bad=0;budget.good=0;
    }
    let artSerial = 0, artUrl = "", originalSource = "", lastCoverPos = NaN, lastCoverFrame = -Infinity;
    let lastCoverVisual=null,lastCoverKey="",lastCoverTransform=null;
    let canvasWidth=0,canvasHeight=0;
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
      if (panel.hidden&&studio.hidden) idle = setTimeout(() => stage.classList.add("sleep"), 1750);
    }
    function resize() {
      const w = stage.clientWidth, h = stage.clientHeight;
      if (!w || !h) return;
      bezel.resize(w,h);
      const cw=wall.clientWidth||w,ch=wall.clientHeight||h;
      if(cw!==canvasWidth||ch!==canvasHeight){canvasWidth=cw;canvasHeight=ch;updateCover(msNow(),true);}
      fit();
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

    let mapSlotLooks=[];
    function makeBox(line, type, prior, lineIndex) {
      const box = document.createElement("div");
      box.className = (type === "map" ? "map" : "bubble " + type) + (prior ? " prior" : " current");
      box.dataset.entrance=opts.boxStyle;
      if (type === "map") {
        const classic=mapSlotLooks[lineIndex]==="classic";
        box.dataset.mapStyle=classic?"classic":"route";
        box.innerHTML=tile(classic)+`<div class="mapbody"><div class="phrase" dir="auto"></div>
          <div class="place">${icon("move")} ${classic?"Central Park, New York":lyricMapLabel(line.text)}</div></div>`;
      } else {
        box.innerHTML = `<span class="bubble-skin" aria-hidden="true"><svg class="tail" viewBox="0 0 32 30">
          <path d="M0 2h25c-2 12-1 21 5 27C15 26 4 20 0 2Z"/></svg></span><div class="phrase" dir="auto"></div>
          ${type==="out"&&!prior?'<span class="delivered" hidden aria-hidden="true">Delivered</span>':""}`;
      }
      const phrase = box.querySelector(".phrase");
      if (prior) phrase.textContent = line.text;
      else {
        phrase.setAttribute("aria-label", line.text);
        const group = document.createElement("span");
        group.setAttribute("aria-hidden","true");
        const shown = document.createDocumentFragment();
        const heroIndex=line.words.reduce((best,item,i)=>graphemes(item.word.trim()).length>graphemes(line.words[best]?.word.trim()||"").length?i:best,0);
        for (const [index,{word,at}] of line.words.entries()) {
          const before=word.match(/^\s*/u)[0], after=word.match(/\s*$/u)[0];
          const token=document.createElement("span"), hero=index===heroIndex;
          token.className=hero?"kinetic-word hero":"kinetic-word";
          const ink=document.createElement("span");
          ink.className="word-ink";ink.textContent=word.trim();token.append(ink);
          kineticNodes.push({token,at,index,hero,anim:null});
          shown.append(before,token,after);
        }
        group.append(shown);
        phrase.append(group);
        if(opts.karaoke&&line.voices?.length){
          for(const voice of line.voices){
            const el=document.createElement("span");
            el.className="voice-line";el.textContent=voice.text;el.style.visibility="hidden";
            phrase.append(el);
          }
          phrase.setAttribute("aria-label",[line.text,...line.voices.map(v=>v.text)].join(" "));
        }
      }
      return box;
    }

    function changeLine(i, jump) {
      const boxStyle=opts.boxStyle;
      const animateChange = !jump && motion() && playing();
      // Capture only at line boundaries, before replacing the thread.
      const bubble=boxStyle==="bubble";
      const positions = new Map(), preciseMove=animateChange&&(bubble||!activeLight);
      if (preciseMove) for (const box of thread.children)
        if (!box.hidden) positions.set(box.dataset.lyricIndex,box.getBoundingClientRect());
      const available=lines[i+1] && lines[i] ? lines[i+1].at-lines[i].at : Infinity;
      const rows = threadRows(lines,i,opts.mode);
      const arrival=entrance(rows.at(-1)?.type,available,boxStyle);
      const glide="cubic-bezier(.28,.06,.22,1)";
      // A location card starts a new exchange. Lift the outgoing stack as
      // one layer, preserving its existing geometry until the fade finishes.
      if(boxStyle==="bubble"){
        const mapIndex=rows.findLastIndex(row=>row.type==="map");
        if(mapIndex>0)rows.splice(0,mapIndex);
        thread.parentNode.querySelector(".departing")?.remove();
        if(animateChange&&rows.at(-1)?.type==="map"&&thread.childElementCount){
          const old=thread.cloneNode(false);
          old.classList.add("departing");
          old.setAttribute("aria-hidden","true");
          old.append(...thread.children);
          thread.after(old);
          const exit=animate(old,[{opacity:1,translate:"0 0"},{opacity:0,translate:"0 -52%"}],
            arrival.duration*.74,glide);
          if(exit)exit.finished.then(()=>old.remove(),()=>old.remove());
          else old.remove();
        }
      }
      cursor = i;
      for(const node of kineticNodes){node.anim?.cancel();}
      sceneMotion?.pulse?.cancel();sceneMotion=null;
      kineticNodes = []; kineticSeen=0;
      const frag = document.createDocumentFragment();
      for (const { line,type,index } of rows) {
        const node = makeBox(line,type,index !== i,index);
        node.classList.add("thread-item");
        node.dataset.lyricIndex = String(index);
        frag.append(node);
      }
      if (animateChange && thread.childElementCount) {
        const keep = new Set(rows.map(row => String(row.index)));
        const stageRect = stage.getBoundingClientRect();
        for (const old of [...thread.children]) {
          if (old.hidden || keep.has(old.dataset.lyricIndex)) continue;
          const rect = old.getBoundingClientRect();
          if (!rect.width || !rect.height) continue;
          const ghost = old.cloneNode(true);
          ghost.removeAttribute("id");
          ghost.classList.add("leaving");
          ghost.setAttribute("aria-hidden", "true");
          Object.assign(ghost.style, {position:"absolute",left:(rect.left-stageRect.left)+"px",top:(rect.top-stageRect.top)+"px",width:rect.width+"px",margin:"0",pointerEvents:"none",zIndex:"6"});
          stage.append(ghost);
          const exit = animate(ghost,[{opacity:old.classList.contains("prior")?.84:1,transform:"translate3d(0,0,0)"},{opacity:0,transform:"translate3d(0,-.9em,0)"}],430,"cubic-bezier(.22,.61,.36,1)");
          if (exit) exit.finished.then(()=>ghost.remove(),()=>ghost.remove()); else ghost.remove();
        }
      }
      thread.replaceChildren(frag);
      if (!rows.length) return;
      const box = thread.lastElementChild, { type } = rows.at(-1);
      sceneMotion={box,voices:opts.karaoke&&lines[i]?.voices?box.querySelectorAll(".voice-line"):null,map:type==="map",route:box.querySelector(".route-run"),dot:box.querySelector(".route-dot"),
        pin:box.querySelector(".route-pin")||box.querySelector(".pin"),delivered:box.querySelector(".delivered"),lastRoute:-Infinity,deliveredLive:false,lastPulse:-Infinity,pulse:null};
      fit();
      if (!animateChange) return;
      const nextRects=preciseMove?new Map([...thread.children].filter(node=>node!==box&&!node.hidden).map(node=>[node,node.getBoundingClientRect()])):null;
      for (const prior of thread.children) {
        if(!preciseMove){
          if(prior!==box&&!prior.hidden)animate(prior,[{transform:"translateY(.22em)"},{transform:"none"}],230,"cubic-bezier(.16,1,.3,1)");
          continue;
        }
        const from = positions.get(prior.dataset.lyricIndex);
        if (!from?.height || prior.hidden || prior === box) continue;
        const to = nextRects.get(prior);
        if(bubble&&to.width&&to.height){
          // Invert both size and position once, including the compact prior
          // map. Use the same geometry on Light, with no per-frame reads.
          prior.style.transformOrigin="0 0";
          const dx=from.left-to.left,dy=from.top-to.top;
          const sx=from.width/to.width,sy=from.height/to.height;
          // A prior map loses its tall tile and may wrap differently.
          // Counter the card stretch on the label while its bounds shrink.
          const body=prior.querySelector(".mapbody");
          if(body&&Math.abs(sy-sx)>.05){
            body.style.transformOrigin="50% 100%";
            const frames=Array.from({length:9},(_,j)=>{
              const f=j/8;
              const ratio=(sx+(1-sx)*f)/(sy+(1-sy)*f);
              return {transform:"scaleY("+ratio+")"};
            });
            animate(body,frames,arrival.duration,glide);
          }
          animate(prior,[
            {transform:"translate3d("+dx+"px,"+dy+"px,0) scale("+sx+","+sy+")",
              opacity:prior.dataset.lyricIndex===String(i-1)?1:.84},
            {transform:"translate3d(0,0,0) scale(1,1)",opacity:.84}
          ],arrival.duration,glide);
          continue;
        }
        animate(prior,[{ transform:"translate("+(from.left-to.left)+"px,"+(from.bottom-to.bottom)+"px)" },
          { transform:"translateY(-.06em)",offset:.81 },{ transform:"none" }], boxStyle==="slide"?470:410,"cubic-bezier(.16,1,.3,1)");
      }
      box.dataset.entrance = boxStyle;
      animate(box,arrival.frames,arrival.duration,arrival.easing||"cubic-bezier(.22,.62,.26,1)");
      if (type === "map") {
        const delay=Math.round(arrival.duration*.41);
        animate(sceneMotion.pin,[
          {opacity:0,scale:".45"},{opacity:1,scale:"1.13",offset:.62},{opacity:1,scale:"1"}
        ],Math.min(245,arrival.duration*.42),"cubic-bezier(.24,.7,.35,1)",delay);
        animate(box.querySelector(".place"),[{opacity:0,transform:"translateY(.43em)"},{opacity:1,transform:"none"}],
          Math.min(180,arrival.duration*.32),undefined,Math.round(arrival.duration*.65));
      }
    }

    function renderLyrics(pos) {
      if (mode !== "live" || !lines.length) return;
      const time = pos + effectiveLyricOffset, i = indexAt(lines, time), line = lines[i];
      const jump = cursor === -2 || time < lastMs - 80 || Math.abs(time - lastMs) > 550;
      lastMs = time;
      if (cursor !== i) changeLine(i, jump);
      if (!line || line.rest) return;
      {
        const relative=time,moving=motion()&&opts.lyricMotion;
        const scene=sceneMotion;
        const sceneEnd=Math.max(line.at+1,line.end??lines[i+1]?.at??line.at+2000);
        const canMove=motion(), isPlaying=lastPlaying??playing();
        if(scene?.route&&scene.dot&&(jump||Math.abs(time-scene.lastRoute)>=(activeLight?42:27))){
          const f=canMove?clamp((time-line.at)/(sceneEnd-line.at),0,1):1;
          if(f!==scene.routeProgress){
            const [x,y]=lyricRoutePoint(f);
            scene.route.setAttribute("stroke-dashoffset",String(1000*(1-f)));
            scene.dot.setAttribute("transform","translate("+ (x-112).toFixed(2)+" "+(y-91).toFixed(2)+")");
            scene.routeProgress=f;
          }
          scene.lastRoute=time;
        }
        if(scene?.delivered){
          const done=(line.words.at(-1)?.at??sceneEnd)+170;
          const visible=canMove&&isPlaying&&time>=done&&time<Math.min(sceneEnd,done+380);
          if(visible!==scene.deliveredLive){scene.delivered.hidden=!visible;scene.deliveredLive=visible;}
        }
        const count=moving?indexAt(kineticNodes,relative)+1:kineticNodes.length;
        if(opts.karaoke&&scene){
          const idx=moving?count-1:indexAt(kineticNodes,time);
          const active=line.timed&&time<sceneEnd&&!(line.words[idx]?.end<=time)?kineticNodes[idx]?.token:null;
          if(active!==scene.singing){
            scene.singing?.classList.remove("singing");active?.classList.add("singing");scene.singing=active;
          }
          scene.voices?.forEach((el,i)=>{
            const v=line.voices[i],visible=time>=v.at&&time<(Number.isFinite(v.end)?v.end:sceneEnd);
            if(visible!==el.live){el.live=visible;el.style.visibility=visible?"visible":"hidden";}
          });
        }
        const snap=jump||!isPlaying;
        while(kineticSeen>count) {
          const node=kineticNodes[--kineticSeen];
          node.anim?.cancel();node.anim=null;node.token.classList.remove("read");
        }
        if((snap||!moving)&&scene){
          if(scene.pulse){scene.pulse.cancel();scene.pulse=null;}
          if(jump)scene.lastPulse=-Infinity;
        }
        if(snap) for(let j=0;j<kineticSeen;j++) {
          const node=kineticNodes[j];node.anim?.cancel();node.anim=null;
        }
        while(kineticSeen<count) {
          const node=kineticNodes[kineticSeen++];
          node.token.classList.add("read");
          if(!snap&&moving){
            const nextAt=kineticNodes[node.index+1]?.at??sceneEnd;
            const gap=Math.max(0,nextAt-node.at);
            const duration=Math.min(kineticDuration(node.hero,gap),Math.max(0,sceneEnd-node.at));
            const elapsed=Math.max(0,relative-node.at);
            if(scene?.box){
              const window=groupedBounceWindow(kineticNodes,node.index,sceneEnd,scene.lastPulse);
              if(window&&elapsed<55){
                const bounce=boxWordBounce(window,scene.map,activeLight);
                scene.pulse=animate(scene.box,bounce.frames,bounce.duration,"linear");
                if(scene.pulse){scene.lastPulse=node.at;scene.pulse.currentTime=elapsed;}
              }
            }
            if(duration<75||elapsed>=duration)continue;
            node.anim=animate(node.token,wordRiseFrames(node.hero),duration,"linear");
            if(node.anim)node.anim.currentTime=elapsed;

          }
        }
        return;
      }
    }


    function note(message) {
      $(".source").textContent = message;
      $(".fallback small").textContent = message;
    }
    // Keep a small, mount-local cache. Never prefetch the queue or persist lyric text.
    const lyricCache=new Map();
    const lyricIdentity=()=>JSON.stringify([P.data?.item?.metadata?.title,P.data?.item?.metadata?.artist_name,total()]);
    function setRows(rows, provider) {
      lines = timeline(rows, total());
      if (!lines.some(l => !l.rest)) lines = [];
      mapSlotLooks=mapStyles(lines,opts.mode);
      cursor = -2;
      thread.replaceChildren();
      source = lines.length ? provider : "";
      if(track&&source&&rows.length<=1500){
        lyricCache.delete(track);
        if(lyricCache.size>=6)lyricCache.delete(lyricCache.keys().next().value);
        lyricCache.set(track,{rows,provider,identity:lyricIdentity(),lookup:opts.lrclib});
      }
      $(".fallback").hidden = !!lines.length;
      const exact = lines.filter(l => l.timed).length;
      const count = lines.filter(l => !l.rest).length;
      note(!count ? provider : source + " · " + (exact === count ? "Provider word sync" :
        exact ? "Mixed word and line sync" : "Line sync · estimated words"));
      renderLyrics(msNow());
    }
    async function onlineLyrics(id, meta, token, signal) {
      const valid = () => active && token === serial && !signal.aborted;
      if (!id) {
        if (valid()) setRows([], track ? "Open a timed LRC file for this track" : "Play a track in Spotify");
        return;
      }
      let timer, nativeAvailable = false,stopWaiting;
      // Cosmos cannot cancel a dispatched read. Drop this mount's wait
      // immediately on song change or close, including the timeout.
      const cancelled=new Promise(resolve=>{stopWaiting=()=>resolve(null);});
      signal.addEventListener("abort",stopWaiting,{once:true});
      const duration = total();
      try {
        const url = "https://spclient.wg.spotify.com/color-lyrics/v2/track/" + id + "?format=json&vocalRemoval=false&market=from_token";
        const response = await Promise.race([cancelled,S.CosmosAsync?.get(url), new Promise(resolve => { timer = setTimeout(resolve, 5800); })]);
        if (!valid()) return;
        const rows = spotifyRows(response);
        if (rows.some(row => row.text.trim() && Number.isFinite(row.at))) {
          setRows(rows, "Spotify");
          nativeAvailable = !!lines.length;
          if (lines.some(l => l.timed)) return;
        }
      } catch {} finally { clearTimeout(timer);signal.removeEventListener("abort",stopWaiting); }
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
    let coverProbe=null; const sharpCache=new Map(); let sharpAbort=null;
    function releaseProbe(){
      if(!coverProbe)return;
      coverProbe.onload=coverProbe.onerror=null;
      coverProbe.removeAttribute("src");coverProbe=null;
    }
    function cover(meta) {
      const raw = String(meta.image_xlarge_url || meta.image_large_url || meta.image_url || "");
      if (raw === originalSource && artUrl) return;
      releaseProbe();originalSource = raw;
      const image = raw.replace(/^spotify:image:([a-f\d]+)$/i, "https://i.scdn.co/image/$1");
      artUrl = /^(https:\/\/([a-z0-9-]+\.)*(scdn\.co|spotifycdn\.com|spotifycdn\.net|spotify\.com)\/|spotify:|data:image\/|blob:)/i.test(image) ? image : "";
      const version = ++artSerial;
      sharpAbort?.abort(); sharpAbort=null;
      const sharpArtist=String(meta.album_artist_name||meta.artist_name||"").trim().slice(0,180);
      const sharpAlbum=String(meta.album_title||"").trim().slice(0,240);
      const imgs = [$(".art")];
      imgs.forEach(img => { img.hidden = true; img.removeAttribute("src"); });
      if (!artUrl) return;
      const probe = coverProbe = new Image();
      probe.onload = () => {
        if (!active || version !== artSerial) return;
        coverProbe=null;
        imgs.forEach(img => {
          img.src = artUrl;
          img.hidden = false;
          if (opts.intro && mode === "live" && img.classList.contains("art")) animate(img,[{opacity:0},{opacity:1}],360);
        });
        if (sharpArtist && sharpAlbum) {
          const key=artIdentity(sharpArtist)+"|"+artIdentity(sharpAlbum);
          const upgrade=url=>{
            if(!url||!active||version!==artSerial)return;
            const hi=new Image();
            hi.onload=()=>{ if(active&&version===artSerial&&hi.naturalWidth>=1000) imgs.forEach(img=>{img.src=url;}); };
            hi.src=url;
          };
          if (sharpCache.has(key)) upgrade(sharpCache.get(key));
          else {
            sharpAbort=new AbortController();
            resolveSharpArtwork(sharpArtist,sharpAlbum,sharpAbort.signal)
              .then(url=>{ sharpCache.set(key,url||""); upgrade(url); })
              .catch(()=>{});
          }
        }
      };
      probe.onerror = () => { if (version === artSerial){artUrl = "";coverProbe=null;} };
      probe.src = artUrl;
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
      if (different) lyricDraft=null;
      for (const a of all(".title")) a.textContent = meta.title || item?.name || "SpicyGlow";
      for (const a of all(".artist")) a.textContent = meta.artist_name || meta.album_artist_name || "";
      cover(meta);
      const cached=!force&&lyricCache.get(uri);
      if(cached&&cached.identity===lyricIdentity()&&(cached.provider.startsWith("Local ")||!opts.fileOnly&&cached.lookup===opts.lrclib)){
        if(different)apply("songLyrics");
        setRows(cached.rows,cached.provider);
        return;
      }
      lyricCache.delete(uri);
      setRows([], "Finding synced lyrics…");
      if(different)apply("songLyrics");
      if(opts.fileOnly){setRows([],"Local only · Open an LRC or TTML file");return;}
      onlineLyrics(id, meta, token, lookup.signal);
    }

    async function importLyrics() {
      const el = $(".file"), file = el.files[0], uri = pendingFileTrack;
      el.value = "";
      if (!file || uri !== track) return;
      if (file.size > 512000) { note("Choose a lyrics file smaller than 500 KB"); return; }
      try {
        const token=serial,text=await file.text();
        if(!active||token!==serial||track!==uri||currentID()!==uri)return;
        const ttml=/\.ttml$/i.test(file.name);
        const rows=ttml?parseTTML(text):parseLRC(text);
        if (!timeline(rows,total()).some(l => !l.rest)) { note("No timestamped lyrics in this file"); return; }
        ++serial;
        lookup?.abort();
        setRows(rows,ttml?"Local TTML":"Local LRC");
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
      const volume=$(".volume input");
      if (root.activeElement!==volume&&volume.valueAsNumber!==v)volume.value=v;
      if (opts.timeline && !dragging) {
        $(".seek input").value = Math.round(playhead / Math.max(1,total()) * 1000);
        const elapsed=$(".elapsed"), text=format(playhead);
        if(elapsed.textContent!==text)elapsed.textContent=text;
      }
      if (opts.timeline) {
        const duration=$(".duration"), text=format(total());
        if(duration.textContent!==text)duration.textContent=text;
      }
    }
    function updateCover(pos,force=false) {
      // Write one transform on the current visible media, not five inherited
      // variables on a fullscreen ancestor each frame. Hidden art and fitted
      // videos need no per-frame styles at all.
      let visual=null;
      for(let i=coverVisuals.length-1;i>=0;i--)if(!coverVisuals[i].hidden){visual=coverVisuals[i];break;}
      if(!visual)return;
      const isVideo=visual!==coverVisuals[0], enabled=motion()&&opts.coverMotion;
      const key=[opts.canvasFrame,mode,enabled,canvasWidth,canvasHeight].join("|");
      const changed=visual!==lastCoverVisual||key!==lastCoverKey;
      if(!force&&!changed&&(!enabled||pos===lastCoverPos||lastCoverTransform===null))return;
      lastCoverVisual=visual;lastCoverKey=key;lastCoverPos=pos;
      const transform=coverDriftTransform(pos,enabled,opts.canvasFrame,isVideo,mode==="mini",canvasWidth,canvasHeight);
      if(transform!==lastCoverTransform||changed||force) {
        if(transform===null)visual.style.removeProperty("--art-drift");
        else visual.style.setProperty("--art-drift",transform);
      }
      lastCoverTransform=transform;
    }

    function videoStep(){
      if(coverPreview){coverPreview.step(msNow(),playing(),opts.artSource==="spotify"&&motion());return;}
      const item=P.data?.item, run=playing(), allow=(opts.artSource==="spotify"||opts.artSource==="vibe")&&motion()&&!document.hidden, now=performance.now();
      const local=localModule.step(localAlbumKey(item),allow,run);
      m8Module.step(item,run,allow&&!local&&(opts.m8Fallback||opts.communityArt),activeLight,now,false,opts.m8Fallback,opts.communityArt);
      const vibeEl=$(".vibe-art");
      if(opts.artSource==="vibe"){const src=vibeForTrack(item?.uri||item?.id||"");if(vibeEl.dataset.src!==src){vibeEl.dataset.src=src;fetch(src).then(r=>r.blob()).then(b=>{vibeEl.src=URL.createObjectURL(b);vibeEl.play().catch(()=>{});}).catch(()=>{vibeEl.src=src;});}vibeEl.hidden=false;if(run&&vibeEl.paused)vibeEl.play().catch(()=>{});if(!run&&!vibeEl.paused)vibeEl.pause();}
      else if(vibeEl&&!vibeEl.hidden){vibeEl.hidden=true;vibeEl.pause();}
      coverModule.step(item?.uri||"",run,allow&&!local&&altState!=="ready"&&opts.artSource!=="vibe",now);
    }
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
    listen(document,"visibilitychange",()=>{videoStep();bezel.step(performance.now(),msNow()/1000,playing(),motion(),activeLight,track,artUrl);resetMotionClock=true;lastPoll=-Infinity;lastFrame=-Infinity;cadenceAt=NaN;cadenceFrames=0;uiCadence=0;resetSampling();wakeFrame();});



    
    function tick(now) {
      if (!active) return;
      if (!document.hidden) {
        if (now - lastPoll >= 200) {
          syncTrack();
          status(); videoStep();
          lastPoll = now;
        }
        if(opts.renderMode==="auto"&&lastPlaying&&motion()&&mode==="live"&&panel.hidden) {
          if(Number.isFinite(lastRefresh)) {
            const light=renderSample(budget,now-lastRefresh);
            if(light!==activeLight)setPerformance(light);
          }
          lastRefresh=now;
        } else if(Number.isFinite(lastRefresh))resetSampling();
        const animateNow=motion(), running=!!lastPlaying;
        if(running&&animateNow){
          if(!Number.isFinite(cadenceAt))cadenceAt=now;
          else{
            cadenceFrames++;
            if(now-cadenceAt>=1500){
              uiCadence=Math.round(cadenceFrames*1000/(now-cadenceAt)); const fb=$(".fps-badge"); if(fb)fb.textContent=uiCadence+" FPS"; stage.classList.toggle("bg-lowfps",uiCadence>0&&uiCadence<50);
              cadenceFrames=0;cadenceAt=now;
              if(!panel.hidden)reportPerformance();
            }
          }
        }else{cadenceFrames=0;cadenceAt=NaN;uiCadence=0;}
        if(resetMotionClock||now-lastClockSample>=95||motionTrack!==track) {
          motionClock.sample(msNow(),now,running,resetMotionClock||motionTrack!==track);
          motionTrack=track;lastClockSample=now;motionDuration=total();resetMotionClock=false;
        }
        playhead=motionClock.read(now,motionDuration);
        if(!stage.classList.contains("clip-exporting"))bezel.step(now,playhead/1000,running,animateNow,activeLight,track,artUrl);
        if((running&&animateNow)||now-lastFrame>=48){
          lastFrame=now;renderLyrics(playhead);
        }
        if (now-lastCoverFrame>=(opts.renderMode==="full"?15.5:32)) {
          updateCover(playhead);lastCoverFrame=now;
        }
      }
      scheduleFrame();
    }
    function save() {
      try { localStorage.setItem(KEY, JSON.stringify(opts)); return true; } catch { return false; }
    }
    function apply(key) {
      if(!key||key==="mesh")wall.classList.toggle("mesh",opts.mesh);
      if(!key||key==="bgEffect")stage.dataset.bgEffect=opts.bgEffect||"none";
      if(!key||["artSource","canvasFrame","canvasZoom","canvasX","canvasY"].includes(key)){
        const frame=canvasFraming(opts.canvasFrame,opts.canvasZoom,opts.canvasX,opts.canvasY);
        stage.dataset.canvasFrame=frame.mode;
        wall.style.setProperty("--canvas-frame-zoom",String(frame.zoom));
        wall.style.setProperty("--canvas-focus-x",frame.x+"%");wall.style.setProperty("--canvas-focus-y",frame.y+"%");
        wall.style.setProperty("--canvas-pan-x",frame.panX.toFixed(3)+"%");wall.style.setProperty("--canvas-pan-y",frame.panY.toFixed(3)+"%");
        $(".canvas-zoom-value").textContent=Math.round(frame.zoom*100)+"%";
        $(".canvas-frame-control").hidden=opts.artSource==="photo";
        $(".m8-settings").hidden=opts.artSource==="photo";
        for(const detail of all(".canvas-frame-detail"))detail.hidden=opts.artSource==="photo"||frame.mode==="fit"||frame.mode==="full"||frame.mode==="top";
      }
      const lyric=activeLyricPrefs();
      effectiveLyricOffset=lyric.offset;
      for (const el of all("[data-opt]")) {
        const opt=el.dataset.opt, val=Object.hasOwn(lyric,opt)?lyric[opt]:opts[opt];
        if (el.type === "checkbox") el.checked = val;
        else if(el.dataset.opt!==key||el.value!==String(val))el.value=val;
      }
      $(".clock").hidden = !opts.clock;
      $(".rail").hidden = !opts.rail;
      $(".seek").hidden = !opts.timeline;
      if (!opts.timeline) dragging = false;
      stage.classList.toggle("still", !motion());
      if(!key||key==="mode")mapSlotLooks=mapStyles(lines,opts.mode);
      stage.dataset.theme=opts.theme;
      stage.dataset.innerReflection=opts.innerReflection?'on':'off';
      $(".v11-pair").hidden=opts.theme==="mono"||opts.bezelAccent!=="mix";
      $(".v11-a").hidden=opts.theme==="mono"||!(opts.bezelAccent==="custom"||opts.bezelAccent==="mix"&&opts.neonPair==="custom");
      $(".v11-b").hidden=opts.theme==="mono"||!(opts.bezelAccent==="mix"&&opts.neonPair==="custom");
      stage.style.setProperty("--shade", clamp(opts.shade,0,85) / 100);
      $(".sync-value").textContent = (lyric.offset > 0 ? "+" : "") + lyric.offset + " ms";
      if(!key||["lyricWidth","songLyrics"].includes(key)) {
        const w=lyricWidths(lyric.lyricWidth);
        stage.style.setProperty("--lyric-letter",w.letter.toFixed(4)+"em");
        stage.style.setProperty("--lyric-word",w.word.toFixed(4)+"em");
        stage.style.setProperty("--lyric-room",w.room.toFixed(2)+"vw");
        $(".width-value").textContent=w.pct+"%";
        if(key)fit();
      }
      updateLyricTools();
      $(".dock [data-do=clock]").setAttribute("aria-pressed", String(opts.clock));
      if (!key || key === "clock") resize();
      if (!key || ["reduce","coverMotion","artSource","canvasFrame","canvasZoom","canvasX","canvasY"].includes(key)) updateCover(msNow(),true);
      if(!key||key==="renderMode"){
        if(key)resetSampling();
        setPerformance(opts.renderMode==="light"||opts.renderMode==="auto"&&budget.light);
      }
      if (!key || ["mode","offset","songLyrics","reduce","lyricMotion","karaoke"].includes(key)) {
        cursor = -2;
        renderLyrics(msNow());
      }
      if (!motion()) for (const a of animations) a.cancel();
      if(!key || key==="artSource" || key==="reduce" || key==="m8Fallback" || key==="communityArt" || key==="nopxxFallback") videoStep();
      if(!key||key==="fileOnly"){
        $('[data-opt="lrclib"]').disabled=opts.fileOnly;
        $('[data-do="reload"]').disabled=opts.fileOnly;
      }
      if((key==="fileOnly"||key==="lrclib"&&!opts.fileOnly)&&!source.startsWith("Local "))syncTrack(true);
      if(!key||["reduce","renderMode","theme","innerReflection","neon","neonEnabled","heatShimmer","glow","bezelAccent","neonPair","neonA","neonB"].includes(key)){bezel.step(performance.now(),msNow()/1000,playing(),motion(),activeLight,track,artUrl);wakeFrame();}
    }
    function stopIntro() { clearTimeout(delay1); clearTimeout(delay2); }
    function view(next) {
      if (mode === next) return;
      const from = wall.getBoundingClientRect(), old = mode;
      mode = next;
      stage.classList.remove("mini","wide","live");
      stage.classList.add(next);
      if(old&&from.width>0){
        const to=wall.getBoundingClientRect();
        const mask=next!=="mini"&&to.width>=from.width&&to.height>=from.height?coverReveal(from,to):null;
        if(mask){
          animate(wall,[{clipPath:mask.from},{clipPath:mask.to}],next==="wide"?mask.duration:380,
            next==="wide"?"cubic-bezier(.58,.52,.35,1)":"cubic-bezier(.19,.91,.25,1)");
        }else if(to.width&&to.height){
          const x=from.left+from.width/2-to.left-to.width/2,y=from.top+from.height/2-to.top-to.height/2;
          const base=next==="mini"?"translateX(-50%)":"translateX(0px)";
          const scale=Math.min(1.24,from.width/to.width,from.height/to.height);
          animate(wall,[{transform:`${base} translate(${x}px,${y}px) scale(${scale})`,opacity:.8},{transform:base,opacity:1}],380);
        }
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
      if(open&&!studio.hidden)showMix(false);
      panel.hidden = !open;
      if(open)reportArt();
      $(".settings-toggle").setAttribute("aria-expanded",String(open));
      $(".settings-reset-confirm").hidden = true;
      if (open) {
        stopIntro();
        animate(panel,[{opacity:0,transform:"translateY(-9px) scale(.98)"},{opacity:1,transform:"none"}],170);
      }
      if(open){
        panel.scrollTop=0;
        $('.panel [data-do="dismiss"]').focus({preventScroll:true});
      }else stage.focus({preventScroll:true});
      wake();
    }
    async function enterFullscreen(){
      if (document.fullscreenElement===host)return true;
      if (typeof host.requestFullscreen!=="function")return false;
      try{await host.requestFullscreen();return document.fullscreenElement===host;}catch{return false;}
    }
    function fullscreen() {
      if (document.fullscreenElement===host) return document.exitFullscreen?.().catch(() => {});
      return enterFullscreen().then(ok=>{if(!ok)S.showNotification?.("Fullscreen is unavailable in this Spotify window.");});
    }
    function seek(ms) {
      if (!total()) return;
      const target = clamp(Math.round(ms), 0, total());
      P.seek(target === 1 ? 0 : target);
      resetMotionClock=true;lastMs = -Infinity;
      lastPoll = -Infinity;
    }
    const studio=$(".mix-studio"), mixToggle=$(".mix-toggle"), mixStart=$(".mix-start"), mixCompare=$(".mix-compare");
    let mixId="",mixRows=[],mixRevision=0,mixFocus=null,cancelMixRead=null;
    function invalidateMix(){
      ++mixRevision;
      cancelMixRead?.();
      cancelMixRead=null;
    }
    const mixText=(selector,value)=>{$(".mix-"+selector).textContent=value;};
    const mixInfo=t=>!t?"":[t.bpm?Number(t.bpm.toFixed(1))+" BPM":"Tempo unknown",t.key||"Key unknown",
      t.energy==null?"":"Energy "+Math.round(100*t.energy)+"%"].filter(Boolean).join(" · ");
    const mixReason=(a,b)=>mixPair(a,b)?.reason||"Both songs need a tempo or both need a key to compare.";
    function mixPlan(reset){
      const first=mixRows[mixStart.selectedIndex];
      if(!first)return;
      const order=mixOrder(first,mixRows);
      if(reset){
        mixCompare.replaceChildren(...mixRows.map(t=>new Option(t.name,t.uri)));
        mixCompare.options[mixStart.selectedIndex].disabled=true;
        mixCompare.value=order[0]?.track.uri||mixRows.find(t=>t!==first).uri;
      }
      const second=mixRows[mixCompare.selectedIndex];
      mixText("match",mixInfo(first)+" → "+mixInfo(second)+" · "+mixReason(first,second));
      const list=$(".mix-list");
      list.replaceChildren();
      if(!order.length)mixText("list","No comparable tracks. Try Spotify’s Smart Reorder.");
      for(const {track,reason} of order){
        const li=document.createElement("li"),name=document.createElement("span");
        name.textContent=track.name;li.append(name,reason);list.append(li);
      }
    }
    listen(mixStart,"change",()=>mixPlan(true));
    listen(mixCompare,"change",()=>mixPlan(false));
    function mixCandidates(rows,label,start){
      mixRows=[...new Map(rows.filter(Boolean).map(t=>[t.uri,t])).values()];
      $(".mix-plan").hidden=mixRows.length<2;
      const count=mixRows.filter(t=>t.bpm||t.key).length;
      mixText("status",label+" · "+mixRows.length+" songs · "+count+" with tempo (BPM) or key. "+
        (count>1?"Up to 12 suggestions use these details and energy when available.":"Open Mix in Spotify, then refresh. Missing details limit suggestions."));
      if(mixRows.length<2)return;
      mixStart.replaceChildren(...mixRows.map(t=>new Option(t.name,t.uri)));
      if(mixRows.some(t=>t.uri===start))mixStart.value=start;
      mixPlan(true);
    }
    function mixVisible(){
      const rows=[];
      for(const row of document.querySelectorAll('main [data-testid="tracklist-row"],[role="main"] [data-testid="tracklist-row"]')){
        const link=row.querySelector('a[href^="/track/"]');
        const match=link?.getAttribute("href").match(/^\/track\/([a-zA-Z0-9]{22})(?:[?#]|$)/);
        if(!match||!row.getClientRects().length)continue;
        const cells=[...row.querySelectorAll('[role="gridcell"],[data-testid*="bpm"],[data-testid*="key"]')]
          .filter(cell=>!cell.contains(link)).flatMap(cell=>[cell.textContent.trim(),cell.getAttribute("aria-label")||""]);
        const bpm=cells.map(c=>c.match(/^(\d{1,3}(?:\.\d+)?)\s*BPM(?:[ ·•|/]+(?:[1-9]|1[0-2])[AB])?$/i)?.[1]).find(Boolean);
        const key=cells.map(c=>c.match(/^(?:key\s*:?\s*|\d+(?:\.\d+)?\s*BPM[ ·•|/]+)?((?:[1-9]|1[0-2])[AB])$/i)?.[1]).find(Boolean);
        rows.push(mixTrack({uri:"spotify:track:"+match[1],name:link.textContent,bpm,key}));
      }
      return rows;
    }
    function refreshMix(){
      if(studio.hidden)return;
      invalidateMix();
      const data=P.data||{},history=S.Platform?.History;
      const page=mixPlaylist(history?.location?.pathname||location.pathname);
      const context=mixPlaylist(data.context?.uri||data.context_uri||data.contextUri);
      mixId=page||context;
      const main=page&&document.querySelector('main,[role="main"]');
      const heading=main?.querySelector?.("h1")?.textContent?.trim();
      const title=heading||(mixId===context&&data.context?.metadata?.context_description)||mixId;
      mixText("playlist",mixId?(page?"Open playlist · ":"Playback playlist · ")+title:"No playlist selected. Open your own playlist in Spotify.");
      const visible=page?mixVisible():[];
      const byUri=new Map(visible.filter(Boolean).map(t=>[t.uri,t]));
      const read=row=>{
        const t=mixTrack(row),extra=byUri.get(t?.uri);
        return extra?{...t,bpm:t.bpm||extra.bpm,key:t.key||extra.key}:t;
      };
      let queue=[];
      try{queue=Array.from(S.Queue?.nextTracks||[]).slice(0,100).map(read);}catch{}
      const current=read(data.item),next=queue[0];
      mixText("current",current?.name||"Track unavailable");mixText("a",mixInfo(current));
      mixText("next",next?.name||"Queue unavailable");mixText("b",mixInfo(next));
      mixText("pair",current&&next?mixReason(current,next):"Refresh to check the current queue.");
      const buttons=main?[...main.querySelectorAll('button,[role="button"]')].filter(n=>n.getClientRects().length&&!n.disabled):[];
      const find=label=>buttons.find(n=>(n.getAttribute("aria-label")||n.textContent).trim().toLowerCase()===label);
      mixFocus=find("smart reorder")||find("mix");
      const canOpen=!!mixId&&(!!page||typeof history?.push==="function");
      $(".mix-open").disabled=!canOpen;
      mixText("open",page?"Return to Spotify playlist":"Open playlist in Spotify");
      mixText("native",mixFocus?(find("smart reorder")?"Smart Reorder":"Mix")+" control detected. Review changes in Spotify.":
        canOpen?"Look for Mix on your playlist. Some accounts won’t show it.":"Open your playlist manually in Spotify.");
      $('[data-do="mix-load"]').disabled=!mixId||typeof S.Platform?.PlaylistAPI?.getContents!=="function";
      if(mixId&&typeof S.Platform?.PlaylistAPI?.getContents!=="function")
        $(".mix-native").textContent+=" This version can’t load the full playlist.";
      if(visible.length>=2)mixCandidates(visible,"Visible playlist rows",current?.uri);
      else mixCandidates([current,...queue],"Queue snapshot",current?.uri);
    }
    async function loadMix(){
      invalidateMix();
      const revision=mixRevision,id=mixId;
      let timeout;
      const deadline=new Promise(resolve=>{
        cancelMixRead=()=>resolve(null);
        timeout=setTimeout(cancelMixRead,12000);
      });
      const button=$('[data-do="mix-load"]');
      button.disabled=true;$(".mix-plan").hidden=true;mixText("status","Loading song details…");
      try{
        const result=await Promise.race([deadline,S.Platform.PlaylistAPI.getContents("spotify:playlist:"+id)]);
        if(revision!==mixRevision||!active)return;
        const items=Array.isArray(result)?result:result?.items;
        if(!Array.isArray(items)||!items.length)throw Error();
        const known=new Map(mixRows.map(t=>[t.uri,t]));
        const rows=items.slice(0,500).map(mixTrack).filter(Boolean).map(t=>{
          const other=known.get(t.uri);
          return {...t,bpm:t.bpm||other?.bpm,key:t.key||other?.key,energy:t.energy??other?.energy};
        });
        if(!rows.length)throw Error();
        mixCandidates(rows,"Loaded playlist · first 500 max",P.data?.item?.uri);
      }catch{
        if(revision===mixRevision&&active)mixText("status","Can’t load song details. Refresh to use the queue instead.");
      }finally{
        clearTimeout(timeout);
        if(revision===mixRevision&&active){cancelMixRead=null;button.disabled=false;}
      }
    }
    function showMix(open){
      if((open&&clipRecorder.busy)||open===!studio.hidden)return;
      if(open)P.addEventListener?.("songchange",refreshMix);
      else P.removeEventListener?.("songchange",refreshMix);
      studio.hidden=!open;mixToggle.setAttribute("aria-expanded",String(open));
      if(open){
        settings(false);refreshMix();studio.scrollTop=0;
        $('[data-do="mix-close"]').focus({preventScroll:true});
      }else{
        invalidateMix();mixRows=[];mixFocus=null;mixStart.replaceChildren();mixCompare.replaceChildren();
        $(".mix-list").replaceChildren();wake();
      }
    }
    function openMix(){
      const history=S.Platform?.History;
      if(!mixId||studio.hidden)return;
      const here=mixPlaylist(history?.location?.pathname||location.pathname)===mixId;
      if(!here&&!mixNavigate(history,mixId)){
        mixText("native","Navigation unavailable. Open the playlist manually in Spotify.");return;
      }
      const focus=here&&mixFocus;
      close();
      if(focus?.isConnected)focus.focus({preventScroll:false});
    }
    const actions = {
      mix:()=>showMix(studio.hidden),"mix-close":()=>showMix(false),"mix-refresh":refreshMix,"mix-load":loadMix,"mix-open":openMix,
      close, screen:fullscreen, dismiss:() => settings(false), settings:() => settings(panel.hidden),
      mini:() => view("mini"), album:() => view(mode === "wide" ? "mini" : "wide"), lyrics:() => view("live"),
      replay:() => seek(msNow() - 10000), forward:() => seek(msNow() + 10000),
      back:() => P.back(), next:() => P.next(), play:() => P.togglePlay(), mute:() => P.toggleMute(),
      clock:() => { opts.clock = !opts.clock; apply("clock"); save(); },
      chat:() => { opts.mode = "mixed"; apply("mode"); save(); view("live"); },
      map:() => { opts.mode = "map"; apply("mode"); save(); view("live"); },
      import:() => { pendingFileTrack = track; $(".file").click(); },
      reload:() => syncTrack(true),
      "save-song-lyrics":()=>{
        if(currentID()!==track){syncTrack();updateLyricTools("Song changed. Adjust the new song first.");return;}
        if(!songLyrics.save(track,activeLyricPrefs())){updateLyricTools("Could not save these settings on this PC.");return;}
        lyricDraft=null;apply("songLyrics");updateLyricTools("Saved timing and width for this song.");
      },
      "clear-song-lyrics":()=>{
        if(currentID()!==track){syncTrack();return;}
        if(!songLyrics.clear(track)){updateLyricTools("Could not remove the saved settings.");return;}
        lyricDraft=null;apply("songLyrics");
      },
      "default-lyrics":()=>{
        if(currentID()!==track){syncTrack();return;}
        const old=lyricPrefs(opts.offset,opts.lyricWidth);
        Object.assign(opts,activeLyricPrefs());
        if(!save()){Object.assign(opts,old);updateLyricTools("Could not save the default settings.");return;}
        lyricDraft=null;apply("songLyrics");updateLyricTools(songLyrics.get(track)?"Default saved. This song keeps its own settings.":"Saved as the default for songs without custom settings.");
      },
      "reset-prompt":() => { $(".settings-reset-confirm").hidden = false; },
      "reset-cancel":() => { $(".settings-reset-confirm").hidden = true; },
      reset:() => {
        $(".settings-reset-confirm").hidden = true;
        const retry = (opts.lrclib||opts.fileOnly)&&!source.startsWith("Local ");
        lyricDraft=null; Object.assign(opts,defaults); apply(); save(); if (retry) syncTrack(true);
      }
    };
    listen(stage,"pointermove",wake);
    listen(stage,"pointerdown",wake);
    listen(stage,"click",e => {
      const button = e.target.closest("[data-do]");
      const action = button?.dataset.do;
      if(!studio.hidden&&!studio.contains(e.target)&&action!=="mix"){
        showMix(false);if(!button)return;
      }
      if (!panel.hidden && !panel.contains(e.target) && action !== "settings") {
        settings(false); if (!button) return;
      }
      if (!button) {
        if (e.target.closest("summary")) return;
        if (e.target.closest(".wall")) { stopIntro(); view(mode === "mini" ? "wide" : mode === "wide" ? "live" : mode); }
        return;
      }
      if (!["play","mute","forward","replay","back","next","screen"].includes(action)) stopIntro();
      const result = actions[action]?.();
      if (result?.catch) result.catch(() => S.showNotification?.("This control is unavailable on the current device."));
      if (panel.contains(button) && ["album","lyrics"].includes(action)) settings(false);
      if(action==="settings"&&button.closest(".fallback")&&!panel.hidden){
        $(".lyric-group").open=true;$(".lyric-files").open=true;
        $(".lyric-files summary").focus();
      }else if (active&&studio.hidden&&panel.hidden&&e.detail&&action!=="import") stage.focus({preventScroll:true});
      lastPoll = -Infinity;
    });
    listen(stage,"input",e => {
      const el = e.target, key = el.dataset.opt;
      if (key==="offset"||key==="lyricWidth") {
        if(currentID()!==track){syncTrack();return;}
        lyricDraft={...activeLyricPrefs(),[key]:Number(el.value)};
        lyricDraft=lyricPrefs(lyricDraft.offset,lyricDraft.lyricWidth);
        apply(key);
      } else if (key && Object.hasOwn(defaults,key)) {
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
    if(window.__spicyglow_fixture)listen(window,"spicy-box-style",event=>{
      if(boxOptions.includes(event.detail)){opts.boxStyle=event.detail;apply("boxStyle");}
    });
    listen(window,"keydown",e => {
      if (!active || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") {
        e.preventDefault(); e.stopImmediatePropagation();
        if(clipRecorder.busy)clipRecorder.abort();else if(!studio.hidden){showMix(false);mixToggle.focus();}else if (!panel.hidden){settings(false);$('.tools [data-do="settings"]').focus();} else close();
        return;
      }
      if(clipRecorder.busy){
        e.preventDefault();e.stopImmediatePropagation();
        return;
      }
      wake();
      if (e.key === "Tab") {
        const available = all("button,input,select,summary,a[href]").filter(el => el.getClientRects().length && !el.disabled && !el.matches('[aria-disabled="true"]') && (panel.hidden || panel.contains(el)) && (studio.hidden||studio.contains(el)));
        const index = available.indexOf(root.activeElement), count = available.length;
        e.preventDefault(); e.stopImmediatePropagation();
        if (count) available[index < 0 ? (e.shiftKey ? count - 1 : 0) : (index + (e.shiftKey ? -1 : 1) + count) % count].focus();
        return;
      }
      if(e.key.toLowerCase()==="s"&&(!panel.hidden||root.activeElement?.dataset.do==="settings")&&!root.activeElement?.matches("input,select")){
        e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)actions.settings();return;
      }
      if (root.activeElement?.matches("button,input,select,summary,a[href]")&&
          !(panel.hidden&&studio.hidden&&root.activeElement.matches("button")&&["l","f"].includes(e.key.toLowerCase()))) return;
      const fn = ({ " ":actions.play, arrowleft:() => seek(msNow()-5000), arrowright:() => seek(msNow()+5000),
        f:fullscreen, s:actions.settings, l:() => { stopIntro(); view(mode === "live" ? "wide" : "live"); } })[e.key.toLowerCase()];
      if (fn) { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat || e.key.startsWith("Arrow")) fn(); }
    },true);
    listen(window,"resize",resize);
    listen(reduced,"change",() => apply("reduce"));
    const update = () => { if (active) { syncTrack(); videoStep(); bezel.step(performance.now(),msNow()/1000,playing(),motion(),activeLight,track,artUrl); resetMotionClock=true; lastPoll = -Infinity; wakeFrame(); } };
    P.addEventListener?.("songchange",update);
    P.addEventListener?.("onplaypause",update);
    function close() {
      if (!active) return;
      clipRecorder.dispose();clipShare.disconnect();clearClip();clearTimeout(clipToastTimer);
      active = false; serial++;
      lyricCache.clear();invalidateMix();lookup?.abort(); life.abort();releaseProbe();
      P.removeEventListener?.("songchange",update);
      if(!studio.hidden)P.removeEventListener?.("songchange",refreshMix);
      P.removeEventListener?.("onplaypause",update);
      stopIntro(); clearTimeout(idle); clearTimeout(idleFrame); cancelAnimationFrame(frame); bezel.close(); coverModule?.close(); m8Module.close(); localModule.close();
      for (const anim of animations) anim.cancel();
      if (document.fullscreenElement === host) document.exitFullscreen?.().catch(() => {});
      host.remove();
      previouslyFocused?.focus?.({ preventScroll:true });
      instance = null;
    }

    apply(); syncTrack(true); status();
    view("live");
    wake(); tick(performance.now());
    return { close, enterFullscreen };
  }

  let instance = null;
  function start() {
    const S = window.Spicetify;
    if (!S?.Player?.getProgress || !document.body) return setTimeout(start, 400);
    const toggle = () => {
      if (instance) instance.close();
      else {
        instance = mount(S);
        if(navigator.userActivation?.isActive!==false)void instance.enterFullscreen();
      }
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
    const glowBtn = document.createElement("button");
    glowBtn.textContent = "SpicyGlow";
    glowBtn.title = "SpicyGlow kholo (Ctrl+Alt+L)";
    Object.assign(glowBtn.style,{position:"fixed",top:"64px",right:"18px",zIndex:"2147483647",padding:"9px 16px",borderRadius:"999px",border:"1px solid rgba(255,255,255,.35)",background:"linear-gradient(120deg,#7c6cff,#31d8ed)",color:"#fff",font:"600 13px system-ui,sans-serif",cursor:"pointer",boxShadow:"0 6px 24px rgba(0,0,0,.45)"});
    glowBtn.addEventListener("click",toggle);
    document.body.appendChild(glowBtn);
  }
  start();
})();
