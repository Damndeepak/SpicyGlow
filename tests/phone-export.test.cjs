const test = require("node:test");
const assert = require("node:assert/strict");
const {phoneClipSettings,phoneClipArgs,phoneFramePacing,phoneEncoderPacing} = require("../spicy-glow.js");

test("phone MP4 caps 4K size at 1080p and defaults to 30 FPS without changing orientation", () => {
  assert.deepEqual(phoneClipSettings("2160-vertical"),{quality:"1080-vertical",fps:30});
  assert.deepEqual(phoneClipSettings("2160-desktop"),{quality:"1080-desktop",fps:30});
  assert.deepEqual(phoneClipSettings("720-vertical"),{quality:"720-vertical",fps:30});
});
test("phone encoder uses H.264, 4:2:0, silent AAC and a progressive MP4 container", () => {
  const args=phoneClipArgs("capture","4.250",60);
  const value=k=>args[args.indexOf(k)+1];
  assert.equal(value("-c:v"),"libx264");
  assert.equal(value("-vf"),"fps=60,format=yuv420p");
  assert.equal(value("-c:a"),"aac");
  assert.ok(args.includes("anullsrc=r=48000:cl=stereo"));
  assert.equal(value("-movflags"),"+faststart");
  assert.equal(value("-t"),"4.250");
  assert.equal(args.at(-1),"clip.mp4");
});

test("60 fps uses H.264 level 4.2; 30 fps remains available in level 4.1", () => {
  const fast=phoneClipArgs("capture","3",60), compat=phoneClipArgs("capture","3",30);
  assert.equal(fast[fast.indexOf("-level:v")+1],"4.2");
  assert.equal(compat[compat.indexOf("-level:v")+1],"4.1");
  assert.equal(compat[compat.indexOf("-vf")+1],"fps=30,format=yuv420p");
  assert.deepEqual(phoneClipSettings("1080-vertical",30),{quality:"1080-vertical",fps:30});
});
test("does not treat a 30 FPS stream, a long freeze or padded encode as smooth 60", () => {
  assert.equal(phoneFramePacing(177,3000,34),true);
  assert.equal(phoneFramePacing(90,3000,34),false);
  assert.equal(phoneFramePacing(172,3000,120),false);
  assert.equal(phoneEncoderPacing({out:180,duplicate:2}),true);
  assert.equal(phoneEncoderPacing({out:180,duplicate:90}),false);
  assert.equal(phoneEncoderPacing(null),false);
});

test("balanced 45 FPS accepts the measured 47–48 FPS source and rejects a slow or frozen source", () => {
  const args=phoneClipArgs("capture","4.500",45);
  assert.equal(args[args.indexOf("-vf")+1],"fps=45,format=yuv420p");
  assert.equal(args[args.indexOf("-level:v")+1],"4.2");
  assert.equal(args[args.indexOf("-g")+1],"90");
  assert.equal(phoneFramePacing(470,10000,42,45),true);
  assert.equal(phoneFramePacing(480,10000,42,45),true);
  assert.equal(phoneFramePacing(430,10000,42,45),false);
  assert.equal(phoneFramePacing(480,10000,130,45),false);
  assert.equal(phoneFramePacing(480,10000,42,60),false);
});
test("45 FPS stays exact and a 24 frame-per-second window is not marked smooth",()=>{
 const a=phoneClipArgs("capture","6",45);
 assert.equal(a[a.indexOf("-vf")+1],"fps=45,format=yuv420p");
 assert.equal(phoneFramePacing(144,6000,60,45),false);
 assert.equal(phoneFramePacing(270,6000,37,45),true);
});

test("a 50 FPS window with a gap still saves its valid 45 FPS file",()=>{
 const {phoneCaptureDelivery}=require("../spicy-glow.js");
 assert.deepEqual(phoneCaptureDelivery("720-vertical",45,250,5000,142),{quality:"720-vertical",fps:45,warning:true});
});
test("60 FPS is kept if pacing is good; a slower capture saves at 1080p/30",()=>{
 const {phoneCaptureDelivery}=require("../spicy-glow.js");
 assert.deepEqual(phoneCaptureDelivery("720-vertical",60,295,5000,35),{quality:"720-vertical",fps:60});
 assert.deepEqual(phoneCaptureDelivery("720-vertical",60,250,5000,142),{quality:"1080-vertical",fps:30,fallback:true});
 assert.deepEqual(phoneCaptureDelivery("1080-desktop",45,120,5000,51),{quality:"1080-desktop",fps:30,fallback:true});
 const a=phoneClipArgs("capture","5",30,[1080,1920]);
 assert.equal(a[a.indexOf("-vf")+1],"fps=30,scale=1080:1920:flags=bicubic,format=yuv420p");
});

test("phone conversion retry uses the completed recording after encoder failure", async () => {
  const {makePhoneClipRecovery}=require("../spicy-glow.js");
  const recovery=makePhoneClipRecovery();
  const recording={blob:new Blob(["original"],{type:"video/webm"}),start:1200,end:3400};
  recovery.keep(recording);
  await assert.rejects(recovery.convert(async source=>{
    assert.equal(source,recording);
    throw Error("encoder download failed");
  }),/encoder download failed/);
  assert.equal(recovery.available,true);
  const mp4=new Blob(["converted"],{type:"video/mp4"});
  assert.equal(await recovery.convert(async source=>{
    assert.equal(source,recording);
    assert.equal(await source.blob.text(),"original");
    return mp4;
  }),mp4);
  assert.equal(recovery.available,false);
});

test("closing the player discards a completed recording and ignores late conversion", async () => {
  const {makePhoneClipRecovery}=require("../spicy-glow.js");
  const recovery=makePhoneClipRecovery();
  recovery.keep({blob:new Blob(["original"])});
  let resolve;
  const inFlight=recovery.convert(()=>new Promise(r=>{resolve=r;}));
  recovery.clear();
  resolve(new Blob(["late"]));
  assert.equal(await inFlight,null);
  assert.equal(recovery.available,false);
});
