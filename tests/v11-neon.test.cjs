const test=require("node:test");
const assert=require("node:assert/strict");
const {makeV11Bezel}=require("../spicy-glow.js");
const key="spotify:track:AAAAAAAAAAAAAAAAAAAAAA";
const opts=()=>({neonEnabled:true,neonMotion:true,glow:76,neon:"normal",bezelAccent:"art",theme:"original"});
function fixture(S={}){
  let gradient, rails=[], current=[];
  const ctx={
    setTransform(){},clearRect(){},
    fillRect(...r){rails.push(r);},
    createConicGradient(){current=[];return{addColorStop:(...a)=>current.push(a)};},
    set fillStyle(v){gradient=v;rails=[];}
  };
  const canvas={dataset:{},style:{},getContext:()=>ctx};
  const o=opts(),api=makeV11Bezel(canvas,S,o);
  return {o,api,canvas,get rails(){return rails;},get stops(){return current;},get gradient(){return gradient}};
}
global.window={devicePixelRatio:2};
global.document={hidden:false};
test("V11 retains 86 px bezels, 97 conic stops and a single asymmetric glow",()=>{
  const t=fixture();t.api.resize(1280,800);t.api.step(40,0,true,true,false,key,"");
  assert.deepEqual(t.rails,[[0,0,1280,86],[0,714,1280,86],[0,86,86,628],[1194,86,86,628]]);
  assert.equal(t.canvas.width,1280);assert.equal(t.stops.length,97);
  assert.equal(t.stops[0][1],t.stops.at(-1)[1]);
  const a=t.stops.map(([,p])=>+p.match(/,([.\d]+)\)$/)[1]);
  assert.ok(Math.max(...a)>.6 && Math.min(...a)===0);
});
test("markers move V11 glow, disabling it removes the canvas, paused frames hold",async()=>{
  const t=fixture({getAudioData:async()=>({beats:[{start:0,duration:.5},{start:.5,duration:.5},{start:1,duration:.5}]})});
  t.api.resize(1280,800);
  t.api.step(40,0,true,true,false,key,"");
  await Promise.resolve();await Promise.resolve();await Promise.resolve();await Promise.resolve();
  t.api.step(100,.1,true,true,false,key,"");
  const a=t.stops.map(x=>x[1]);assert.equal(t.canvas.dataset.beatMode,"beat-markers");
  t.api.step(240,.26,true,true,false,key,"");assert.notDeepEqual(t.stops.map(x=>x[1]),a);
  t.api.step(380,.26,false,true,false,key,"");
  assert.equal(t.canvas.hidden,false);
  const paused=t.stops;t.api.step(550,.26,false,true,false,key,"");assert.equal(t.stops,paused);
  t.o.neonEnabled=false;t.api.step(700,.3,true,true,false,key,"");assert.equal(t.canvas.hidden,true);
  t.api.close();
});
test("red and blue custom settings use the legacy gradient without changing light geometry",()=>{
  const t=fixture();t.api.resize(1600,900);t.o.bezelAccent="custom";t.o.neonA="#ff2200";
  t.api.step(30,0,true,true,false,key,"");
  assert.match(t.stops[0][1],/^rgba\(255,44,11,/);
  t.o.neonA="#003388";for(let now=90;now<1400;now+=60)t.api.step(now,.115*now/1000,true,true,false,key,"");
  assert.match(t.stops[0][1],/^rgba\(1[12],60,141,/);
});
test("no beat data still gives moving glow and reduce-motion hides it",()=>{
 const t=fixture(); t.api.resize(1280,800);t.api.step(50,0,true,true,false,key,""); const a=t.stops.map(k=>k[1]);
 t.api.step(550,.5,true,true,false,key,"");assert.notDeepEqual(t.stops.map(k=>k[1]),a);assert.equal(t.canvas.dataset.beatMode,"free-drift");
 t.api.step(600,.6,true,false,false,key,"");assert.equal(t.canvas.hidden,true);
});
