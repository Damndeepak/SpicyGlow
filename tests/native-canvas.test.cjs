const test=require("node:test");
const assert=require("node:assert/strict");
const {looksLikeSpotifyCanvas,findNativeCanvas,mountNativeCanvas}=require("../spicy-glow.js");
const a="spotify:track:AAAAAAAAAAAAAAAAAAAAAA",b="spotify:track:BBBBBBBBBBBBBBBBBBBBBB";
const blob="blob:https://open.spotify.com/decoded-clip";
function setup(){
  const draws=[], callbacks=new Map();
  let i=0,track=a,flag=true,marker=null;
  const native={isConnected:true,readyState:4,videoWidth:450,videoHeight:800,duration:6.5,loop:false,mediaKeys:null,currentTime:0,currentSrc:blob,
    closest(s){return s==="[data-track-uri]"?(marker?{getAttribute:()=>marker}:null):s.includes("canvas-renderer")&&flag?{}:null;},
    requestVideoFrameCallback(cb){callbacks.set(++i,cb);return i;},
    cancelVideoFrameCallback(id){callbacks.delete(id);}
  };
  const doc={hidden:false,querySelectorAll:()=>doc.children,children:[native]};
  const notes=[];
  const ctx={drawImage(...x){draws.push(x)}};
  const mirror={width:1,height:1,hidden:true,getContext:()=>ctx};
  const run=mountNativeCanvas(mirror,s=>notes.push(s),doc,()=>track);
  function frame(now,pos){const [id,f]=[...callbacks.entries()][0];callbacks.delete(id);f(now,{mediaTime:pos});}
  return {native,doc,notes,run,mirror,draws,callbacks,ctx,frame,setTrack(s){track=s;},marker(s){marker=s;},explicit(x){flag=x;}};
}
test("accepts a short native Canvas video whose source is not a public MP4 and loop is off",()=>{
  const s=setup();
  assert.equal(findNativeCanvas(s.doc,a).surface,s.native);
  assert.equal(s.native.loop,false);
  s.explicit(false);assert.equal(findNativeCanvas(s.doc,a),null);
  s.native.currentSrc="https://canvaz.scdn.co/upload/artist/demo/video/aaaa.cnvs.mp4?x=y";
  assert.equal(findNativeCanvas(s.doc,a).surface,s.native);
  assert.equal(looksLikeSpotifyCanvas("https://canvaz.scdn.co.evil.example/video/aaaa.cnvs.mp4"),false);
  s.native.mediaKeys={};assert.equal(findNativeCanvas(s.doc,a),null);
  s.native.mediaKeys=null;s.marker(b);assert.equal(findNativeCanvas(s.doc,a),null);
  assert.equal(findNativeCanvas(s.doc,"spotify:episode:AAAAAAAAAAAAAAAAAAAAAA"),null);
});
test("renders already-decoded frames only, caps drawing, cancels on pause and hides on opt-out",()=>{
  const s=setup();
  s.run.step(a,true,true,0);assert.equal(s.mirror.hidden,true);
  s.run.step(a,true,true,250);
  assert.deepEqual(s.draws[0],[s.native,0,0,405,720]);assert.equal(s.mirror.hidden,false);assert.equal(s.notes.at(-1),"ready");
  assert.equal(s.callbacks.size,1);
  s.frame(255,.05);assert.equal(s.draws.length,1);
  s.frame(300,.1);assert.equal(s.draws.length,2);
  s.run.step(a,false,true,350);assert.equal(s.callbacks.size,0);
  s.run.step(a,false,false,400);assert.equal(s.mirror.hidden,true);assert.equal(s.mirror.width,1);
});
test("rejects stale frames across tracks, but explicitly bound reused clips work",()=>{
  const s=setup();s.run.step(a,true,true,0);s.run.step(a,true,true,250);
  s.setTrack(b);s.frame(310,.5);assert.equal(s.draws.length,1);
  s.run.step(b,true,true,320);assert.equal(s.mirror.hidden,true);
  s.run.step(b,true,true,680);assert.equal(s.mirror.hidden,true);
  s.marker(b);s.run.step(b,true,true,750);s.run.step(b,true,true,1050);
  assert.equal(s.mirror.hidden,false);s.run.close();assert.equal(s.callbacks.size,0);
});
test("stops safely when the browser will not display a protected or unavailable frame",()=>{
  const s=setup();s.ctx.drawImage=()=>{throw Error("not permitted");};
  s.run.step(a,true,true,0);s.run.step(a,true,true,250);
  assert.equal(s.mirror.hidden,true);assert.equal(s.callbacks.size,0);
  assert.equal(s.notes.at(-1),"unavailable");
});