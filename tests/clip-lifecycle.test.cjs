const test=require("node:test"),assert=require("node:assert/strict");
const {makeClipRecorder}=require("../spicy-glow.js");

test("cancel, lost share and failed startup release the clip recorder for another attempt",{timeout:2000},async()=>{
  const host={},listeners=new Set(),messages=[],videos=[];
  const track={readyState:"live",addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn)};
  const stream={getVideoTracks:()=>[track]};
  let failure=false;
  global.MediaRecorder=class {static isTypeSupported(){return true;}};
  global.HTMLCanvasElement=class {captureStream(){}};
  global.MediaStream=class {};
  global.document={fullscreenElement:host,createElement(){
    const video={pause(){this.paused=true;},play(){return failure?Promise.reject(Error("Start failed")):new Promise(()=>{});}};
    videos.push(video);return video;
  }};
  const rec=makeClipRecorder({host,marker:{},share:{live:()=>stream},windowID:()=>1,currentTrack:()=>1,
    status:msg=>messages.push(msg),showRetry(){}});
  const save=()=>rec.save({quality:"720-vertical",format:"webm",fps:30,start:0,end:3000});
  for(const action of ["abort","end","fail","dispose"]){
    failure=action==="fail";
    const job=save();
    await Promise.resolve();
    assert.equal(rec.busy,true);
    if(action==="end")for(const fn of listeners)fn();
    if(action==="abort")rec.abort();
    if(action==="dispose")rec.dispose();
    await job;
    assert.equal(rec.busy,false);assert.equal(listeners.size,0);
    assert.equal(videos.at(-1).paused,true);assert.equal(videos.at(-1).srcObject,null);
  }
  await save();
  assert.equal(videos.length,4);
  assert.ok(messages.includes("Start failed"));
});
