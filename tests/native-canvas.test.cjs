const test=require("node:test");
const assert=require("node:assert/strict");
const {findNativeCanvas,directCanvasURL,mountNativeCanvas}=require("../spicy-glow.js");
const a="spotify:track:AAAAAAAAAAAAAAAAAAAAAA",b="spotify:track:BBBBBBBBBBBBBBBBBBBBBB";
const cdn="https://canvaz.scdn.co/upload/artist/demo/video/aaaa.cnvs.mp4";
const blob="blob:https://open.spotify.com/decoded-clip";
function fixture(getQuality=()=>"full"){
  const draws=[],events=new Map();let id=0,track=a,marker=null,isPanel=true,explicit=true,loads=0,plays=0;
  const native={isConnected:true,readyState:4,videoWidth:450,videoHeight:800,duration:6,loop:false,autoplay:true,muted:true,controls:false,mediaKeys:null,currentTime:0,currentSrc:blob,
    closest(s){ if(s.startsWith("[data-track-uri]"))return marker?{getAttribute:()=>marker}:null;
      if(s.includes("music-video"))return null;
      if(s.includes("canvas-renderer"))return explicit?{}:null;
      return isPanel?{}:null;
    },
    requestVideoFrameCallback(){throw Error("Native compositor callbacks are not required");}
  };
  const doc={hidden:false,children:[native],querySelectorAll:()=>doc.children,querySelector:()=>isPanel?{}:null,
    defaultView:{requestAnimationFrame(f){events.set(++id,f);return id;},cancelAnimationFrame(i){events.delete(i);}}};
  const notes=[];
  const direct={hidden:true,currentTime:0,readyState:2,mediaKeys:null,src:"",paused:true,
    play(){plays++;this.paused=false;return Promise.resolve();},pause(){this.paused=true;},
    removeAttribute(){this.src="";},load(){loads++;}
  };
  const mirror={width:1,height:1,hidden:true,getContext:()=>({drawImage(...args){draws.push(args)}})};
  const run=mountNativeCanvas(mirror,s=>notes.push(s),doc,()=>track,direct,getQuality);
  const raf=(now)=>{const p=[...events][0];if(!p)throw Error("no paint");events.delete(p[0]);p[1](now);};
  function prime(){run.step(a,true,true,0);run.step(a,true,true,250);}
  return {native,mirror,direct,events,raf,prime,notes,run,draws,doc,
    set track(x){track=x;},set marker(x){marker=x;},set panel(x){isPanel=x;},set explicit(x){explicit=x;},
    get plays(){return plays;},get loads(){return loads;}};
}
test("short silent Canvas in a real Now Playing panel works without a Canvas-specific class",()=>{
  const f=fixture();
  f.explicit=false; f.native.readyState=1;
  assert.equal(findNativeCanvas(f.doc,a).surface,f.native);
  f.native.duration=250;assert.equal(findNativeCanvas(f.doc,a),null);
  f.native.duration=6;f.native.muted=false;f.native.volume=1;assert.equal(findNativeCanvas(f.doc,a),null);
  f.native.muted=true;f.panel=false;assert.equal(findNativeCanvas(f.doc,a),null);
  f.explicit=true;f.native.mediaKeys={};assert.equal(findNativeCanvas(f.doc,a),null);
});
test("an advancing native clock moves the mirror without video-frame callbacks",()=>{
  const f=fixture();f.prime();
  assert.equal(f.mirror.hidden,true);assert.equal(f.draws.length,0);assert.equal(f.notes.at(-1),"loading");
  f.native.currentTime=.03;f.raf(283);assert.equal(f.draws.length,1);assert.equal(f.notes.at(-1),"ready");
  f.native.currentTime=.09;f.raf(350);assert.equal(f.draws.length,2);
  assert.deepEqual(f.draws[1],[f.native,0,0,405,720]);
  f.run.step(a,false,true,420);assert.equal(f.events.size,0);
});
test("a genuinely frozen native animation reuses only an already exposed tokenless Spotify Canvas URL",()=>{
  const f=fixture();f.native.currentSrc=cdn;f.prime();
  f.raf(1210);assert.equal(f.direct.src,cdn);assert.equal(f.plays,1);assert.equal(f.notes.at(-1),"recovering");
  f.raf(1250);assert.equal(f.direct.hidden,true);
  f.direct.currentTime=.09;f.raf(1310);assert.equal(f.direct.hidden,false);assert.equal(f.notes.at(-1),"ready");
  f.run.step(a,false,true,1360);assert.equal(f.direct.paused,true);
  f.run.step(a,false,false,1390);assert.equal(f.direct.src,"");assert.equal(f.direct.hidden,true);assert.equal(f.loads,1);
});
test("a frozen blob, signed URL, and protected clip never cause an independent play request",()=>{
  for(const value of [blob,cdn+"?signed=example",cdn+"#offset","http://canvaz.scdn.co/upload/artist/demo/video/aaaa.cnvs.mp4"]){
    const f=fixture();f.native.currentSrc=value;f.prime();f.raf(1250);assert.equal(f.plays,0);assert.equal(f.notes.at(-1),"stalled");
    assert.equal(directCanvasURL({surface:f.native,media:value}),"");
  }
  const f=fixture(); f.native.currentSrc=cdn; f.native.mediaKeys={};
  assert.equal(directCanvasURL({surface:f.native,media:cdn}),"");
});
test("stale video cannot be shown on a different song unless verified for that song",()=>{
  const f=fixture();f.prime();f.native.currentTime=.3;f.raf(300);assert.equal(f.mirror.hidden,false);
  f.track=b;f.native.currentTime=.5;f.raf(370);assert.equal(f.mirror.hidden,true);
  f.run.step(b,true,true,380);f.run.step(b,true,true,650);assert.equal(f.mirror.hidden,true);
  // Retrying from a newly verified DOM binding permits intentional Canvas reuse.
  f.marker=b;f.run.step(b,true,true,700);f.run.step(b,true,true,950);
  f.native.currentTime=.62;f.raf(990);assert.equal(f.mirror.hidden,false);f.run.close();assert.equal(f.events.size,0);
});
test("decoded frames avoid repeated mirror copies and can follow 60 FPS source cadence",()=>{
  const f=fixture();let decoded=0;
  f.native.getVideoPlaybackQuality=()=>({totalVideoFrames:decoded,droppedVideoFrames:0});
  f.prime();f.native.currentTime=.017;decoded=1;f.raf(267);
  assert.equal(f.draws.length,1);
  f.native.currentTime=.034;f.raf(284);assert.equal(f.draws.length,1);
  f.native.currentTime=.051;decoded=2;f.raf(301);assert.equal(f.draws.length,2);
  f.native.currentTime=.068;decoded=3;f.raf(318);assert.equal(f.draws.length,3);
  f.native.currentTime=.35;f.raf(600);assert.equal(f.draws.length,4);
  f.native.currentTime=.37;f.raf(617);assert.equal(f.draws.length,4);
  f.run.close();
});

test("Auto and Light retain moving frames while bounding texture uploads and canvas dimensions",()=>{
  for(const [quality,max] of [["auto",600],["light",480]]){
    const f=fixture(()=>quality);let decoded=0;
    f.native.getVideoPlaybackQuality=()=>({totalVideoFrames:decoded,droppedVideoFrames:0});
    f.prime();
    for(let i=1;i<=60;i++){f.native.currentTime=i/60;decoded=i;f.raf(250+i*1000/60);}
    assert.equal(f.mirror.hidden,false);
    assert.equal(f.mirror.height,max);
    assert.ok(f.draws.length>=28&&f.draws.length<=31);
    f.run.close();
  }
});

test("Auto follows a 30 fps source across uneven display ratios",()=>{
  for(const hz of [60,75,120,144]){
    const f=fixture(()=>"auto");
    let decoded=0;
    f.native.getVideoPlaybackQuality=()=>({totalVideoFrames:decoded,droppedVideoFrames:0});
    f.prime();
    for(let i=1;i<=hz*3;i++){
      f.native.currentTime=i/hz;
      decoded=Math.floor(i*30/hz);
      f.raf(250+i*1000/hz);
    }
    assert.ok(f.draws.length>=89&&f.draws.length<=91,hz+" Hz: "+f.draws.length);
    f.run.close();
  }
});

test("a late play rejection after pause cannot clear the resumed cover",async()=>{
  const f=fixture();let reject;
  f.native.currentSrc=cdn;f.prime();
  f.direct.play=()=>new Promise((_,fail)=>{reject=fail;});
  f.raf(1210);
  f.run.step(a,false,true,1220);
  f.direct.play=()=>Promise.resolve();
  f.run.step(a,true,true,1230);
  reject(Error("Interrupted"));await Promise.resolve();
  assert.equal(f.direct.src,cdn);
  f.run.close();
  assert.equal(f.events.size,0);
});
