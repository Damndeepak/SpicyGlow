"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { timeline, parseLRC, spotifyRows, estimate, indexAt, kind } = require("../spicy-glow.js");

test("word cues preserve spacing, boundaries and the last word end", () => {
  const [line] = timeline(parseLRC("[00:01.20]<00:01.20>Blue <00:01.580>sky<00:02.80>"));
  assert.equal(line.timed, true);
  assert.equal(line.text, "Blue sky");
  assert.deepEqual(line.words.map(w => w.at), [1200,1580]);
  assert.equal(indexAt(line.words,1579), 0);
  assert.equal(indexAt(line.words,1580), 1);
});
test("repeat times, fractions, global offset and CRLF", () => {
  const lines = timeline(parseLRC("[offset:+125]\r\n[00:03.5][00:13.50]<00:03.5>blue <00:04.0>night"));
  assert.deepEqual(lines.map(l => l.at), [3375,13375]);
  assert.equal(lines[1].words[1].at,13875);
});
test("binary search follows backwards seeks and the instrumental gap", () => {
  const lines = timeline(parseLRC("[00:01.00]A\n[00:03.00]♪\n[00:08.10]B"));
  assert.deepEqual([8100,3100,1050,990].map(t => indexAt(lines,t)),[2,1,0,-1]);
  assert.equal(lines[1].rest,true);
  assert.equal(lines[2].n,1);
});
test("unsynced, absent and malformed records cannot create false cues", () => {
  assert.deepEqual(spotifyRows({lyrics:{syncType:"UNSYNCED",lines:[{words:"x"}]}}),[]);
  assert.deepEqual(spotifyRows(undefined),[]);
  assert.deepEqual(timeline(parseLRC("[ar:Unknown]\n[00:77.12]bad\nNo time")),[]);
  assert.deepEqual(timeline(spotifyRows({lyrics:{syncType:"LINE_SYNCED",lines:[{words:"x"}]}})),[]);
});
test("Spotify string timestamps and zero end times use next line for estimates", () => {
  const data = {lyrics:{syncType:"LINE_SYNCED",lines:[
    {startTimeMs:"2000",endTimeMs:"0",words:"Another quiet road"},{startTimeMs:"3800",words:"Blue"}
  ]}};
  const [first] = timeline(spotifyRows(data));
  assert.equal(first.timed,false);
  assert.equal(first.words.length,3);
  assert.equal(first.words[0].at,2000);
  assert.ok(first.words[2].at < 3800 && first.words[2].at > 2600);
});
test("manual timestamps out of order fall back without reversing the playhead", () => {
  assert.equal(timeline(parseLRC("[00:02]<00:03>one <00:02>two"))[0].timed,false);
});
test("mixed layout alternates bubbles around a map, with two fixed modes", () => {
  assert.deepEqual([0,1,2,3].map(n=>kind({n,text:"road"},"mixed")),["in","out","map","out"]);
  assert.equal(kind({n:2,text:"lake"},"chat"),"in");
  assert.equal(kind({n:1,text:"sky"},"map"),"map");
  assert.equal(kind(null,"mixed"),"rest");
});
test("text survives Unicode and markup-like lyrics", () => {
  for (const t of ["रात फिर आएगी","空の色","<b>plain</b> text","We’ll go"]) {
    assert.equal(estimate(t,0,1500).map(w=>w.word).join(""),t);
  }
});
test("blank timestamps and duplicate cues keep the first non-empty line", () => {
  const lines = timeline(parseLRC("[00:01]\n[00:01]A\n[00:01]B\n[00:02]C\n[00:03]"));
  assert.equal(lines.length,3);
  assert.deepEqual(lines.map(l=>l.text),["A","C",undefined]);
  assert.equal(lines[2].rest,true);
});
test("a spoken intro does not change the order around an anchored map", () => {
  const lines = timeline(parseLRC("[00:00]Intro\n[00:01]Question\n[00:02]Answer\n[00:03]Central Park\n[00:05]Follow up"));
  assert.deepEqual(lines.slice(1).map(l => kind(l,"mixed")),["in","out","map","out"]);
});

const { letterCues, phaseTravel, graphemes, matchesRecording } = require("../spicy-glow.js");

test("V11 motion advances, holds, recoils and finishes smoothly", () => {
  assert.equal(phaseTravel(0),0);
  assert.equal(phaseTravel(1),1);
  assert.equal(phaseTravel(.38),phaseTravel(.44));
  assert.ok(phaseTravel(.62)<phaseTravel(.44));
  assert.ok(phaseTravel(.85)>phaseTravel(.69));
});

test("letters use word anchors; seeks can move in either direction", () => {
  const [line]=timeline(parseLRC("[00:01.00]<00:01.00>Hello <00:01.21>world<00:02.00>\n[00:03.00]Next"));
  const reveal=t=>line.letters.slice(0,indexAt(line.letters,t)+1).map(x=>x.letter).join("");
  assert.equal(reveal(1000),"H");
  assert.equal(reveal(1039),"H");
  assert.equal(reveal(1040),"He");
  assert.equal(reveal(1210),"Hellow");
  assert.equal(reveal(999),"");
  const quick=letterCues([{at:0,word:"hello"},{at:12,word:"you"}],20);
  assert.ok(quick[4].at<12);
});

test("each letter cue preserves emoji and Hindi graphemes", () => {
  assert.equal(graphemes("👩‍👩‍👧‍👧").length,1);
  assert.equal(graphemes("क्‍ष").length,1);
  assert.equal(graphemes("e\u0301").length,1);
});

test("LRCLIB fallback must match the recording metadata and duration", () => {
  const meta={title:" Example  Track ",artist_name:"Artist",album_title:"Original"};
  const row={trackName:"example track",artistName:"artist",albumName:"original",duration:203};
  assert.equal(matchesRecording(row,meta,201),true);
  assert.equal(matchesRecording({...row,duration:204},meta,201),false);
  assert.equal(matchesRecording({...row,albumName:"Remix"},meta,201),false);
  assert.equal(matchesRecording({...row,artistName:"Cover"},meta,201),false);
});

const { threadRows, coverPose } = require("../spicy-glow.js");

test("mixed thread keeps a compact map and distinct surrounding lyric lines", () => {
  const rows=[{at:0,text:"A"},{at:2400,text:"B"},{at:4300,text:"Map"},{at:7300,text:"Reply"}]
    .map((line,n)=>({...line,n}));
  assert.deepEqual(threadRows(rows,2,"mixed").map(x=>x.type),["in","out","map"]);
  assert.deepEqual(threadRows(rows,3,"mixed").map(x=>x.type),["out","map","out"]);
  assert.equal(new Set(threadRows(rows,3,"mixed").map(x=>x.index)).size,3);
  assert.ok(threadRows(rows,3,"chat").every(x=>x.type!=="map"));
  assert.equal(threadRows(rows,3,"map").length,1);
});

test("thread continuity does not pull a map over an instrumental gap", () => {
  const rows=[{at:0,n:2,text:"Map"},{at:3000,rest:true},{at:7000,n:3,text:"Reply"}];
  assert.deepEqual(threadRows(rows,1,"mixed"),[]);
  assert.deepEqual(threadRows(rows,2,"mixed").map(x=>x.type),["out"]);
  assert.deepEqual(threadRows(rows,-1,"mixed"),[]);
});

test("cover drift follows playback time, with a steady reduced-motion pose", () => {
  assert.notDeepEqual(coverPose(0),coverPose(4000));
  assert.deepEqual(coverPose(4000),coverPose(4000));
  assert.deepEqual(coverPose(4000,false),[0,0,1,1.21]);
  assert.ok(coverPose(60000).every(Number.isFinite));
});

test("quick bubble entrance has bounded squash, overshoot and final rest", () => {
  const { entrance,bubbleLead } = require("../spicy-glow.js");
  const out=entrance("out",1000), map=entrance("map",1000), incoming=entrance("in",1000);
  assert.equal(out.duration,500);
  assert.equal(map.duration,600);
  assert.match(incoming.frames[0].transform,/translate3d\(-/);
  assert.match(out.frames[1].transform,/scale\(1\.009,1\.006\)/);
  assert.match(map.frames[1].transform,/scale\(1\.006,1\.004\)/);
  assert.equal(out.frames.length,3);
  assert.equal(map.frames.length,3);
  const {boxWordBounce}=require("../spicy-glow.js");
  for(const isMap of [false,true])for(const light of [false,true]){
    const {frames}=boxWordBounce(300,isMap,light);
    assert.equal(frames.length,3);
    assert.equal(frames[0].scale,"1 1");
    assert.equal(frames[2].scale,"1 1");
    assert.ok(parseFloat(frames[1].scale)>1&&parseFloat(frames[1].scale)<=1.012);
  }
  assert.equal(out.frames.at(-1).transform,"translate3d(0,0,0) scale(1)");
  assert.ok(entrance("out",120).duration<120);
  assert.equal(bubbleLead(100),10);
  assert.equal(bubbleLead(2000),112);
  assert.equal(bubbleLead(2000,false),0);
});

test("lyric width grows with its saved value and clamps at both ends", () => {
  const {lyricWidths}=require("../spicy-glow.js");
  assert.deepEqual(lyricWidths(42),lyricWidths(85));
  assert.deepEqual(lyricWidths(160),lyricWidths(135));
  assert.deepEqual(lyricWidths(NaN),lyricWidths(100));
  assert.ok(lyricWidths(110).letter>lyricWidths(100).letter);
  assert.ok(lyricWidths(130).room>lyricWidths(110).room);
});

test("neon supports track-fit and independent sweep speeds", () => {
  const {neonPeriod}=require("../spicy-glow.js");
  assert.equal(neonPeriod("normal",240000),20000);
  assert.equal(neonPeriod("strong",240000),neonPeriod("strong",1000));
  assert.ok(neonPeriod("ultra",240000)<neonPeriod("strong",240000));
});

test("neon only accepts valid colours and has three independent two-colour presets", () => {
  const {neonColors,boxOptions}=require("../spicy-glow.js");
  assert.deepEqual(boxOptions,["bubble","slide","glass","pop"]);
  assert.deepEqual(neonColors({accent:"mix",neonPair:"custom",neonA:"#123456",neonB:"#ABCDEF"}),["#123456","#abcdef"]);
  assert.deepEqual(neonColors({accent:"mix",neonPair:"candy"}),["#ff53bf","#52cdff"]);
  assert.equal(new Set(["aurora","candy","sunset"].map(neonPair=>neonColors({accent:"mix",neonPair}).join("/"))).size,3);
  assert.deepEqual(neonColors({accent:"custom",neonA:"red"}),["#805bff"]);
  assert.deepEqual(neonColors({accent:"art"},"#de0099"),["#de0099"]);
});

test("Auto switches to Light only after sustained drops and recovers slowly", () => {
  const {renderSample}=require("../spicy-glow.js");
  const state={light:false,elapsed:0,frames:0,misses:0,bad:0,good:0};
  const play=(ms,count)=>{for(let i=0;i<count;i++)renderSample(state,ms)};
  play(1000/60,180);
  assert.equal(state.light,false);
  renderSample(state,1350);
  play(1000/30,35);
  assert.equal(state.light,false);
  play(1000/30,43);
  assert.equal(state.light,true);
  play(1000/60,220);
  assert.equal(state.light,true);
  play(1000/60,350);
  assert.equal(state.light,false);
});

test("Auto tolerates a 50 Hz screen and ignores isolated wake gaps", () => {
  const {renderSample}=require("../spicy-glow.js");
  const state={light:false,elapsed:0,frames:0,misses:0,bad:0,good:0};
  for(let i=0;i<180;i++)renderSample(state,i%70===0?2000:20);
  assert.equal(state.light,false);
});

test("Neon gradients contain both user colours and degrade invalid values safely",()=>{
  const {neonGradient}=require("../spicy-glow.js");
  const sunset=neonGradient("#ff4d73","#ffb057");
  assert.match(sunset,/#ff4d73/); assert.match(sunset,/#ffb057/);
  assert.match(neonGradient("invalid"),/#805bff/);
});

test("normal neon corrects signed phase drift gently even across a lap boundary",()=>{
  const {neonPhaseCorrection: correction}=require("../spicy-glow.js");
  assert.deepEqual(correction(12000,2000,5000),{phase:2000,rate:1});
  assert.deepEqual(correction(10,4995,5000),{phase:10,rate:1});
  assert.equal(correction(55,4950,5000).rate,1.035);
  assert.equal(correction(4950,55,5000).rate,.965);
});


test("Silver Mono uses a silver edge palette without changing original custom colours", () => {
  const {neonColors}=require("../spicy-glow.js");
  const opts={theme:"mono",accent:"mix",neonPair:"custom",neonA:"#123456",neonB:"#654321"};
  assert.deepEqual(neonColors(opts),["#c5cbd5","#eeebe3"]);
  assert.deepEqual(neonColors({...opts,theme:"original"}),["#123456","#654321"]);
});

test("reference word motion lifts above baseline once and settles at its original pose",()=>{
  const {kineticPose,kineticDuration}=require("../spicy-glow.js");
  for(const hero of [false,true]){
    const duration=kineticDuration(hero);
    assert.ok(kineticPose(0,1,hero)[2]>0);
    assert.ok(kineticPose(duration*.55,1,hero)[2]<0);
    const [alpha,x,y,k,tilt]=kineticPose(duration,1,hero);
    assert.equal(alpha,1);assert.ok(Math.abs(x)+Math.abs(y)+Math.abs(tilt)<1e-8);assert.equal(k,1);
    assert.deepEqual(kineticPose(0,1,hero,false),[1,0,0,1,0]);
  }
});

test("Settings preview label agrees with the extension version",()=>{
  const source=require("node:fs").readFileSync(require.resolve("../spicy-glow.js"),"utf8");
  const version=source.match(/^\/\/ VERSION: .*-(preview\.\d+)$/m)?.[1];
  assert.ok(version);
  assert.ok(source.includes('SpicyGlow <small>'+version+'</small>'));
});

test("word rise has continuous vertical speed through the reveal and settle",()=>{
  const frames=require("../spicy-glow.js").wordRiseFrames();
  const y=f=>f.transform==="none"?0:Number(f.transform.split(",")[1].replace("em",""));
  let last;
  for(let i=0;i<frames.length-1;i++){
    const a=frames[i],b=frames[i+1],rate=(y(b)-y(a))/(b.offset-a.offset);
    const [x1,y1,x2,y2]=a.easing.slice(13,-1).split(",").map(Number);
    if(i)assert.ok(Math.abs(last-rate*y1/x1)<.004);
    last=rate*(1-y2)/(1-x2);
  }
  assert.equal(last,0);
});
