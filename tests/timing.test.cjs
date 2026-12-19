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
