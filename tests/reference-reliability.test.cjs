const test=require('node:test'), assert=require('node:assert/strict');
const {timeline,kineticPose,kineticDuration,graphemes,lyricRoutePoint,lyricMapLabel,coverReveal,edgeSweepRate,entrance}=require('../spicy-glow.js');
test('identical words have independent cues, a short gap caps release, Hindi stays shaped',()=>{
 const t=timeline([{at:0,text:'Same same',tokens:[{at:100,word:'Same '},{at:250,word:'same'}]}],1000)[0];
 assert.deepEqual(t.words.map(x=>x.at),[100,250]);
 assert.equal(t.end,1000);assert.equal(kineticDuration(false,150),135);
 assert.equal(graphemes('क्षि').length,1);
 assert.ok(kineticPose(66)[2]>0);assert.ok(Math.abs(kineticPose(171.6)[2]+.025)<.00001);assert.equal(kineticPose(330)[2],0);
 assert.ok(entrance('map',150).duration<150);
});
test('route advances by distance, anchors both ends and has a neutral location fallback',()=>{
 assert.deepEqual(lyricRoutePoint(-1),[112,91]);assert.deepEqual(lyricRoutePoint(1),[474,42]);
 assert.ok(lyricRoutePoint(.55)[0]>lyricRoutePoint(.45)[0]);
 assert.equal(lyricMapLabel('An unknown road'),'Illustrative route');
 assert.equal(lyricMapLabel('Meet in Paris'),'Paris city centre');
});
test('cover opens proportionally and Strong matches the 2.8-second observed lap',()=>{
 for(const [w,h] of [[1600,900],[900,1600]]){
  const aperture=coverReveal({left:w*.39,top:h*.39,width:w*.22,height:h*.22},{left:0,top:0,width:w,height:h});
  assert.equal(aperture.duration,430);
  assert.equal(aperture.from,'inset(39.000% 39.000% 39.000% 39.000% round 4vmin)');
 }
 assert.equal(1/edgeSweepRate('strong'),2.8);
 assert.ok(edgeSweepRate('normal')<edgeSweepRate('strong')&&edgeSweepRate('strong')<edgeSweepRate('ultra'));
});
test('classic and new maps alternate in the same existing slots and keep the look on seek',()=>{
 const {mapStyles,kind}=require('../spicy-glow.js');
 const rows=Array.from({length:16},(_,n)=>({at:n*1000,n,text:'line'}));
 const styles=mapStyles(rows,'mixed');
 assert.deepEqual(styles.map((mode,i)=>mode?[i,mode]:null).filter(Boolean),[[2,'route'],[8,'classic'],[14,'route']]);
 assert.ok(rows.every((row,i)=>Boolean(styles[i])===(kind(row,'mixed')==='map')));
 assert.deepEqual(mapStyles(rows,'map').slice(0,4),['route','classic','route','classic']);
 assert.equal(mapStyles(rows,'chat').some(Boolean),false);
});
test('a whole-box hop is bounded for Messages and Maps',()=>{
 const {boxWordBounce}=require('../spicy-glow.js');
 for(const map of [true,false])for(const light of [true,false]){
  const action=boxWordBounce(112,map,light);
  assert.ok(action.duration<112&&action.duration>=100);
  assert.match(action.frames[1].translate,/-\d*\.\d+em$/);
  assert.equal(action.frames[0].translate,'0 0');assert.equal(action.frames.at(-1).scale,'1 1');
 }
});

test('soft whole-box motion is grouped, never overlaps, and skips late edges',()=>{
 const {groupedBounceWindow,boxWordBounce}=require('../spicy-glow.js');
 const words=[0,180,360,520,690,860,1030].map(at=>({at}));
 assert.deepEqual(words.map((_,i)=>groupedBounceWindow(words,i,1400)),[0,0,500,0,0,540,0]);
 assert.equal(groupedBounceWindow(words,5,1400,700),0);
 assert.equal(groupedBounceWindow(words,5,950,360),0);
 assert.equal(groupedBounceWindow([0,55,85].map(at=>({at})),2,1100),0);
 const motion=boxWordBounce(500,false,false);
 assert.equal(motion.duration,280);
 assert.equal(motion.frames[1].offset,.46);
 assert.equal(motion.frames[1].translate,'0 -0.037em');
 assert.equal(motion.frames.at(-1).translate,'0 0');
});

test('the haze center follows the neon perimeter, inset from each edge',()=>{
 const {heatEdgePose}=require('../spicy-glow.js');
 const w=1000,h=500,p=2*(w+h);
 for(const [d,x,y,angle] of [[500,500,39,0],[1250,961,250,90],[2000,500,461,0],[2750,39,250,90]]){
   const pose=heatEdgePose(1-d/p,w,h);
   assert.ok(Math.abs(pose.x-x)<1e-8&&Math.abs(pose.y-y)<1e-8);
   assert.equal(pose.angle,angle);
   assert.equal(pose.alpha,1);
 }
 assert.ok(heatEdgePose(1,w,h).alpha<.45);
 const src=require('node:fs').readFileSync(require.resolve('../spicy-glow.js'),'utf8');
 assert.match(src,/clip-exporting[^\n]*\.heat-shimmer\)\s*\{display:none/);
});

test("each word rises vertically without rotation, sideways swing or per-letter layout work",()=>{
 const {wordRiseFrames,kineticDuration}=require('../spicy-glow.js');
 const frames=wordRiseFrames();
 assert.equal(frames[0].transform,'translate3d(0,0.34em,0)');
 assert.equal(frames[0].opacity,0);
 assert.ok(frames.every(f=>f.transform==='none'||/^translate3d\(0,-?[0-9.]+em,0\)$/.test(f.transform)));
 assert.equal(frames.at(-1).transform,'none');
 assert.equal(frames.at(-1).opacity,1);
 assert.equal(kineticDuration(false,40),110);
 const src=require('node:fs').readFileSync(require.resolve('../spicy-glow.js'),'utf8');
 assert.doesNotMatch(src,/shapedReveal|range\.getClientRects/);
});

test("fitted moving video keeps its source geometry, static top artwork drifts gently",()=>{
 const {coverDriftTransform}=require('../spicy-glow.js');
 for(const mode of ['top','fit','full'])assert.equal(coverDriftTransform(2000,true,mode,true,false,1920,1080),null);
 assert.equal(coverDriftTransform(2000,true,'full',false,false,1920,1080),null);
 assert.equal(coverDriftTransform(2000,false,'top',false,false,1920,1080),'translate3d(0,0,0)');
 const top=coverDriftTransform(2000,true,'top',false,false,1920,1080);
 assert.match(top,/^scale\(1\.0\d+\)$/);
 assert.notEqual(top,coverDriftTransform(8000,true,'top',false,false,1920,1080));
 assert.match(coverDriftTransform(2000,true,'fill',true,false,1920,1080),/^translate3d/);
});
