const test=require("node:test"),assert=require("node:assert/strict");
const {cueTime,timeline}=require("../spicy-glow.js");
test("TTML clocks and offsets keep subsecond precision and reject unsupported frame syntax",()=>{
  for(const [stamp,expected] of [["1:02:03.045",3723045],["01:02.3",62300],["1.25s",1250],["125ms",125],["0.5m",30000]])
    assert.equal(cueTime(stamp),expected);
  for(const bad of [null,"","00:75","00:00:00:12","-1s","1f"])assert.ok(Number.isNaN(cueTime(bad)));
});
test("backing metadata survives without converting line estimates into timed words",()=>{
  const voices=[{at:350,text:"Fixture"}];
  const [line]=timeline([{at:0,end:2000,text:"Test",voices}]);
  assert.equal(line.timed,false);
  assert.deepEqual(line.voices,voices);
});
