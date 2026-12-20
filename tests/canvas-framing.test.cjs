const test=require("node:test");
const assert=require("node:assert/strict");
const {canvasFraming,canvasDriftScale,coverLayers}=require("../spicy-glow.js");

test("Fill Screen is the validated default; Fit Whole always shows the entire original",()=>{
  assert.deepEqual(canvasFraming(undefined,undefined,undefined,undefined),
    {mode:"fill",zoom:1,x:50,y:50,panX:0,panY:0});
  assert.deepEqual(canvasFraming("fit",100,100,0),
    {mode:"fit",zoom:1,x:50,y:50,panX:0,panY:0});
  assert.deepEqual(canvasFraming("nonsense",NaN,Infinity,-Infinity),canvasFraming("fill",0,50,50));
});
test("Trim Frame crops a generated 9:16 portrait with 10% baked side margins without stretching",()=>{
  const f=canvasFraming("trim",0,50,50);
  assert.equal(f.zoom,1.28);
  const viewW=1600,viewH=900, sourceW=900,sourceH=1600;
  // Fixture: intended picture spans [10%,90%] horizontally and vertically.
  const cover=Math.max(viewW/sourceW,viewH/sourceH);
  const clipW=viewW/(cover*f.zoom),clipH=viewH/(cover*f.zoom);
  assert.ok(clipW<sourceW*.8);
  assert.ok(clipH<sourceH*.8);
  assert.equal(viewW/clipW,viewH/clipH);
  assert.equal(canvasFraming("trim",500,50,50).zoom,2.28);
});
test("Extreme manual framing of the additional zoom cannot uncover the underlying wall",()=>{
  for(const mode of ["fill","trim"])for(const x of [-80,0,50,100,190])for(const y of [-80,0,50,100,190]){
    const f=canvasFraming(mode,30,x,y);
    assert.ok(f.x>=0&&f.x<=100&&f.y>=0&&f.y<=100);
    assert.ok(Math.abs(f.panX)<=(f.zoom-1)*50+.0001);
    assert.ok(Math.abs(f.panY)<=(f.zoom-1)*50+.0001);
  }
});
test("Animated rotation and translation retain coverage of every wall corner across aspect ratios",()=>{
  for(const [w,h] of [[1920,1080],[2560,1080],[1920,822],[393,852],[700,700]])for(let ms=0;ms<80000;ms+=997){
    const [x,y,base,,,,,,,tilt]=coverLayers(ms,true);
    const scale=canvasDriftScale(w,h,x,y,tilt,base);
    const a=tilt*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
    for(const cx of [-w/2,w/2])for(const cy of [-h/2,h/2]){
      const px=cx-w*x/100,py=cy-h*y/100;
      const ix=(c*px+s*py)/scale,iy=(-s*px+c*py)/scale;
      assert.ok(Math.abs(ix)<=w/2+.0001&&Math.abs(iy)<=h/2+.0001,
        "visible wall at "+[w,h,ms,cx,cy,ix,iy].join("/"));
    }
  }
});