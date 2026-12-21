const test=require("node:test"),assert=require("node:assert/strict");
const {clipTime,clipBounds,clipRegion,clipCleanRegion,clipMimeOptions}=require("../spicy-glow.js");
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
const {makeClipShare}=require("../spicy-glow.js");
class Track extends EventTarget{
 constructor(surface="window"){super();this.surface=surface;this.readyState="live";this.stops=0;}
 getSettings(){return {displaySurface:this.surface};}
 stop(){this.stops++;this.readyState="ended";}
}
const make=(track)=>({getTracks:()=>[track],getAudioTracks:()=>[],getVideoTracks:()=>[track]});
test("one consented capture stream is reused across clips until explicit disconnect",async()=>{
 let prompts=0,track=new Track();const updates=[];
 const share=makeClipShare(async options=>{prompts++;assert.equal(options.audio,false);return make(track);},x=>updates.push(x));
 const [a,b]=await Promise.all([share.connect(),share.connect()]);
 assert.equal(a,b);assert.equal(share.live(),a);
 assert.equal(await share.connect(),a);assert.equal(prompts,1);
 share.disconnect();assert.equal(track.stops,1);assert.equal(share.live(),null);
 track=new Track();await share.connect();assert.equal(prompts,2);
 track.dispatchEvent(new Event("ended"));assert.equal(share.live(),null);
 assert.deepEqual(updates,["connecting","connected","off","connecting","connected","off"]);
});
test("an entire monitor is stopped and never used for a clip",async()=>{
 const track=new Track("monitor"),share=makeClipShare(()=>Promise.resolve(make(track)));
 await assert.rejects(share.connect(),/not the entire screen/);
 assert.equal(track.stops,1);assert.equal(share.live(),null);
});
test("a late picker result cannot reconnect a closed player",async()=>{
 let resolve;const track=new Track(),share=makeClipShare(()=>new Promise(r=>{resolve=r;}));
 const pending=share.connect();share.disconnect();resolve(make(track));
 await assert.rejects(pending,/cancelled/);
 assert.equal(track.stops,1);assert.equal(share.live(),null);
});
const {clipSourceLabel,chooseClipCodec}=require("../spicy-glow.js");
test("clip quality reports upscaling instead of promising extra resolution",()=>{
 assert.match(clipSourceLabel([0,0,540,960],1080,1920),/540 × 960.*Upscaled/);
 assert.doesNotMatch(clipSourceLabel([0,0,1080,1920],1080,1920),/Upscaled/);
});
test("VP9 is preferred only when recording is reported smooth and efficient",async()=>{
 const list=["video/webm;codecs=vp8","video/webm;codecs=vp9"];
 const fast={encodingInfo:async()=>({supported:true,smooth:true,powerEfficient:true})};
 const slow={encodingInfo:async()=>({supported:true,smooth:true,powerEfficient:false})};
 assert.equal((await chooseClipCodec(list,1080,1920,30,24000000,fast))[0],list[1]);
 assert.deepEqual(await chooseClipCodec(list,1080,1920,30,24000000,slow),list);
});

test("portrait and landscape inset the crop without stretching or touching any edge", () => {
  for(const [region,w,h] of [[[656.25,0,607.5,1080],1080,1920],[[0,0,1536,864],1920,1080],[[241.4,2.7,468.2,834],720,1280]]){
    const [sx,sy,sw,sh]=clipCleanRegion(region,w,h);
    const [x,y,cw,ch]=region;
    assert.ok(sx>=x+1.99999 && sy>=y+1.99999);
    assert.ok(sx+sw<=x+cw-1.99999 && sy+sh<=y+ch-1.99999);
    assert.ok(Math.abs(sw/sh-w/h)<1e-8);
    assert.ok(Math.abs(sx+sw/2-(x+cw/2))<1e-8);
    assert.ok(Math.abs(sy+sh/2-(y+ch/2))<1e-8);
  }
});
test("capture-only cadence marker is outside any saved 45 FPS crop",()=>{
 const {clipCadenceInset}=require("../spicy-glow.js");
 for(const [w,h,vw,vh] of [[1920,1080,1920,1080],[2560,1600,1280,800],[1920,1200,1536,960],[1080,1920,540,960]]){
  const inset=clipCadenceInset(w,h,vw,vh);
  for(const [ow,oh] of [[720,1280],[1920,1080]]){
   const crop=clipCleanRegion([0,0,w,h],ow,oh,inset);
   assert.ok(crop[0]>(6*w/vw)&&crop[1]>(6*h/vh));
   assert.ok(Math.abs(crop[2]/crop[3]-ow/oh)<1e-8);
  }
 }
});
