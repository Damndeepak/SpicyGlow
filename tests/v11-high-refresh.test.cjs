const test=require("node:test");
const assert=require("node:assert/strict");
const {makeV11Bezel,makeMotionPlayhead,v11EdgeRails,v11RailVertices,bezelInterval}=require("../spicy-glow.js");

test("GPU V11 rail mesh retains the original strip width and leaves the center transparent",()=>{
 const rails=v11EdgeRails(1920,1080), mesh=v11RailVertices(1920,1080);
 assert.equal(mesh.length,48);
 assert.deepEqual(rails,[[0,0,1920,86],[0,994,1920,86],[0,86,86,908],[1834,86,86,908]]);
 assert.equal(rails.reduce((sum,[x,y,w,h])=>sum+w*h,0),486416);
 assert.ok(Array.from(mesh).every(v=>Math.abs(v)<=1));
 assert.equal(bezelInterval(true,false),1000/60);

 assert.equal(bezelInterval(true,true),1000/30);
 assert.equal(bezelInterval(false,false),1000/30);
});

test("playhead is smooth across coarse samples and resets for pauses, seek and track changes",()=>{
 const clock=makeMotionPlayhead();
 clock.sample(5000,1000,true,true);
 const start=clock.read(1000);
 for(let i=1;i<=12;i++)assert.ok(Math.abs(clock.read(1000+i*1000/120)-(start+i*1000/120))<.001);
 clock.sample(5095,1100,true);
 assert.equal(clock.read(1100),5100);
 assert.ok(clock.read(1100+1000/120)>5108);
 clock.sample(600,1109,true,true);assert.equal(clock.read(1109),600);
 clock.sample(620,1130,false);assert.equal(clock.read(1300),620);
 clock.sample(0,1310,true,true);assert.equal(clock.read(1310),0);
 assert.equal(clock.read(1600,180),180);
 clock.sample(3700,1700,true);assert.equal(clock.read(1700),3700);
});

test("GPU caps a 120 Hz display at 60 border draws without rebuilding geometry; context loss falls back",()=>{
 global.window={devicePixelRatio:1};global.document={hidden:false};
 const events=new Map(), counts={draw:0,mesh:0,gradients:0,phase:[]};
 const gl={
  getExtension:name=>name==="WEBGL_lose_context"?{loseContext(){counts.lost=(counts.lost||0)+1;}}:null,
  createShader:()=>({}),createProgram:()=>({}),createBuffer:()=>({}),
  getShaderParameter:()=>true,getProgramParameter:()=>true,getAttribLocation:()=>0,getUniformLocation:(_,name)=>name,
  shaderSource(){},compileShader(){},attachShader(){},linkProgram(){},useProgram(){},bindBuffer(){},enableVertexAttribArray(){},vertexAttribPointer(){},viewport(){},
  uniform1f(k,v){if(k==="phase")counts.phase.push(v);},uniform2f(){},uniform3f(){},
  bufferData(target,points){counts.mesh++;assert.equal(points.length,48);},
  drawArrays(_,start,size){counts.draw++;assert.equal(size,24);},deleteBuffer(){},deleteProgram(){},deleteShader(){}
 };
 const ctx={setTransform(){},clearRect(){},fillRect(){},set fillStyle(v){},createConicGradient(){counts.gradients++;return{addColorStop(){}};}};
 const gpu={dataset:{},hidden:true,getContext:()=>gl,replaceWith(){},addEventListener:(k,f)=>events.set(k,f),removeEventListener:k=>events.delete(k)};
 const original={dataset:{},hidden:true,cloneNode:()=>gpu,getContext:()=>ctx,replaceWith(){}};
 const setup=makeV11Bezel(original,{}, {neonEnabled:true,glow:76,neon:"normal",bezelAccent:"custom",neonA:"#ff00cc",theme:"original"});
 const track="spotify:track:AAAAAAAAAAAAAAAAAAAAAA";
 setup.resize(1440,900);
 for(let i=0;i<120;i++)setup.step(100+i*1000/120,i/120,true,true,false,track,"");
 assert.equal(gpu.dataset.renderer,"webgl");assert.ok(counts.draw>=59&&counts.draw<=61);assert.equal(counts.mesh,1);assert.equal(counts.gradients,0);
 assert.ok(counts.phase[50]>counts.phase[20]);assert.equal(gpu.hidden,false);
 setup.step(1120,1,false,true,false,track,"");assert.equal(gpu.hidden,false);
 events.get("webglcontextlost")();
 for(let i=0;i<120;i++)setup.step(1200+i*1000/120,1+i/120,true,true,false,track,"");
 assert.equal(original.dataset.renderer,"2d");assert.ok(counts.gradients>=28&&counts.gradients<=32);
 setup.close();setup.close();
 assert.equal(counts.lost,1);assert.equal(events.size,0);
 assert.equal(original.width,1);assert.equal(original.height,1);
});
