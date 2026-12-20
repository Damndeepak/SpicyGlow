const test=require("node:test"),assert=require("node:assert/strict");
const {clipTime,clipBounds,clipRegion,clipMimeOptions}=require("../spicy-glow.js");
test("clip time parses both seconds and m:ss with milliseconds",()=>{
  assert.equal(clipTime("1:04.125"),64125);
  assert.equal(clipTime("32.5"),32500);
  assert.ok(Number.isNaN(clipTime("1:60")));
  assert.ok(Number.isNaN(clipTime("")));
});
test("length and track boundaries are enforced for 4K and 1080p",()=>{
  assert.deepEqual(clipBounds(1000,21000,30000,"2160-vertical"),[1000,21000]);
  assert.throws(()=>clipBounds(0,21000,30000,"2160-desktop"),/Maximum/);
  assert.throws(()=>clipBounds(2000,36000,30000,"1080-vertical"),/within/);
  assert.throws(()=>clipBounds(2000,2500,30000,"1080-vertical"),/within/);
});
test("vertical stage uses the matching center crop at high DPI",()=>{
  assert.deepEqual(clipRegion(3840,2160,1920,1080,{left:656.25,top:0,width:607.5,height:1080}),[1312.5,0,1215,2160]);
  assert.throws(()=>clipRegion(1000,1000,1920,1080,{left:0,top:0,width:700,height:700}),/does not match/);
});
test("Auto falls back from MP4 to WebM and never mislabels WebM as MP4",()=>{
  const recorder={isTypeSupported:m=>m==="video/webm;codecs=vp8"};
  assert.deepEqual(clipMimeOptions("auto",recorder),["video/webm;codecs=vp8"]);
  assert.deepEqual(clipMimeOptions("mp4",recorder),[]);
});
