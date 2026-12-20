const assert=require("node:assert/strict");
const test=require("node:test");
const {publicCanvasSource,findNativeCanvas,mountNativeCanvas}=require("../spicy-glow.js");
const a="spotify:track:AAAAAAAAAAAAAAAAAAAAAA", b="spotify:track:BBBBBBBBBBBBBBBBBBBBBB";
const first="https://canvaz.scdn.co/upload/artist/demo/video/aaaa.cnvs.mp4";
const next="https://canvaz.scdn.co/upload/licensor/demo/video/bbbb.cnvs.mp4";
function fixture(){
  const events=new Map(), states=[];
  let loads=0,plays=0;
  const out={hidden:true,paused:true,readyState:0,src:"",
    addEventListener:(i,f)=>events.set(i,f),
    removeEventListener:(i)=>events.delete(i),
    pause(){this.paused=true;},
    play(){plays++;this.paused=false;return Promise.resolve();},
    removeAttribute(k){this[k]="";},
    load(){loads++;},
  };
  const input={loop:true, isConnected:true, readyState:4,currentSrc:first,closest:()=>null};
  const doc={hidden:false,children:[input],querySelectorAll:()=>doc.children};
  const mod=mountNativeCanvas(out,s=>states.push(s),doc);
  return {out,input,doc,step:mod.step,close:mod.close,events,states,get loads(){return loads;},get plays(){return plays;}};
}
test("accepts only already-loaded public, non-token Canvas CDN media",()=>{
  assert.equal(publicCanvasSource(first),first);
  assert.equal(publicCanvasSource(next),next);
  for(const url of [first+"?token=example",first+"#part",first.replace("https:","http:"),first.replace("canvaz.scdn.co","canvaz.scdn.co.evil.example"),first.replace("https://","https://user:pass@"),first.replace(".cnvs",""),"blob:https://open.spotify.com/demo","https://music.apple.com/example","garbage"]){
    assert.equal(publicCanvasSource(url),"");
  }
});
test("rejects non-track playback, DRM, incomplete or explicitly mismatched native video",()=>{
  const q=fixture();
  assert.equal(findNativeCanvas(q.doc,"spotify:episode:AAAA"),null);
  q.input.mediaKeys={}; assert.equal(findNativeCanvas(q.doc,a),null);
  delete q.input.mediaKeys; q.input.loop=false; assert.equal(findNativeCanvas(q.doc,a),null);
  q.input.loop=true;
  q.input.closest=()=>({getAttribute:()=>b}); assert.equal(findNativeCanvas(q.doc,a),null);
  assert.deepEqual(findNativeCanvas(q.doc,b),{url:first,verified:true});
});
test("loads only after a stable Canvas, clears immediately when disabled or switching tracks",()=>{
  const q=fixture();
  q.step(a,true,true,0);assert.equal(q.out.src,"");
  q.step(a,true,true,500);assert.equal(q.out.src,first);assert.equal(q.out.hidden,true);
  q.out.currentSrc=first;q.out.readyState=2;q.events.get("loadeddata")();
  assert.equal(q.out.hidden,false);assert.equal(q.plays,1);
  q.step(a,false,true,600); assert.equal(q.out.paused,true);
  q.step(b,true,true,700);assert.equal(q.out.src,"");assert.equal(q.out.hidden,true);
  q.step(b,true,true,1500);assert.equal(q.out.src,"");
  q.input.currentSrc=next;q.step(b,true,true,1600);q.step(b,true,true,2000);assert.equal(q.out.src,next);
  q.step(b,true,false,2300);assert.equal(q.out.src,"");assert.equal(q.states.at(-1),"off");
  q.close();assert.equal(q.events.size,0);
});
test("an errored or removed native Canvas returns to the still",()=>{
  const q=fixture();
  q.step(a,true,true,0);q.step(a,true,true,500);
  q.out.error={};q.out.currentSrc=first;
  q.events.get("error")();assert.equal(q.out.src,"");
  q.step(a,true,true,1100);assert.equal(q.out.src,"");
  q.doc.children=[];q.step(a,true,true,1400);assert.equal(q.states.at(-1),"unavailable");
  q.close();
});