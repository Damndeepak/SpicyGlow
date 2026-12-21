const test=require('node:test'), assert=require('node:assert/strict');
const {timeline,kineticPose,kineticDuration,graphemes,lyricRoutePoint,lyricMapLabel,coverReveal,edgeSweepRate,entrance}=require('../spicy-glow.js');
test('identical words have independent cues, a short gap caps release, Hindi stays shaped',()=>{
 const t=timeline([{at:0,text:'Same same',tokens:[{at:100,word:'Same '},{at:250,word:'same'}]}],1000)[0];
 assert.deepEqual(t.words.map(x=>x.at),[100,250]);
 assert.equal(t.end,1000);assert.equal(kineticDuration(false,150),135);
 assert.equal(graphemes('क्षि').length,1);
 assert.equal(kineticPose(66)[2],0);assert.ok(Math.abs(kineticPose(118.8)[2]+.124)<.00001);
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
test('each lyric onset can trigger an independent, bounded whole-box hop for Messages and Maps',()=>{
 const {boxWordBounce}=require('../spicy-glow.js');
 for(const map of [true,false])for(const light of [true,false]){
  const action=boxWordBounce(112,map,light);
  assert.ok(action.duration<112&&action.duration>=100);
  assert.match(action.frames[1].translate,/-\d*\.\d+em$/);
  assert.equal(action.frames[0].translate,'0 0');assert.equal(action.frames.at(-1).scale,'1 1');
 }
});
