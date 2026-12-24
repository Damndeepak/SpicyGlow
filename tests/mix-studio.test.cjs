const test=require("node:test"),assert=require("node:assert/strict");
const {mixPlaylist,mixTrack,mixPair,mixOrder,mixNavigate}=require("../spicy-glow.js");
const id="A".repeat(22);
const track=(letter,bpm,key,energy)=>mixTrack({uri:"spotify:track:"+letter.repeat(22),name:letter,bpm,key,energy});
test("only canonical playlist destinations navigate, without playback",()=>{
  for(const value of ["spotify:playlist:"+id,"/playlist/"+id,"https://open.spotify.com/playlist/"+id+"?si=x"])
    assert.equal(mixPlaylist(value),id);
  for(const value of ["spotify:track:"+id,"/playlist/../evil","/playlist/"+id+"/edit",null])
    assert.equal(mixPlaylist(value),"");
  const paths=[],history={push:path=>paths.push(path)};
  assert.equal(mixNavigate(null,id),false);
  assert.equal(mixNavigate(history,"../"),false);
  assert.equal(mixNavigate({push(){throw Error();}},id),false);
  assert.equal(mixNavigate(history,id),true);
  assert.deepEqual(paths,["/playlist/"+id]);
});
test("missing or malformed values stay unknown and numeric keys need a mode",()=>{
  assert.equal(mixTrack({uri:"spotify:episode:"+id}),null);
  const item={uri:"spotify:track:"+id,metadata:{title:"Fake",bpm:"105",key:"10a"}};
  const a=mixTrack({contextTrack:item});
  assert.equal(a.key,"10A");assert.equal(a.bpm,105);
  const b=mixTrack({...item,metadata:{bpm:"",key:0,energy:false}});
  assert.equal(b.key,"");assert.equal(b.bpm,null);assert.equal(b.energy,null);
  assert.equal(mixPair(a,b),null);
  assert.equal(mixTrack({track:{uri:item.uri,audioFeatures:{key:0,mode:1}}}).key,"8B");
});
test("suggestions follow each previous track, use energy where shared and skip duplicates",()=>{
  const a=track("A",105,"12A",.4),b=track("B",106,"1A",.41),c=track("C",106,"1A",1);
  const d=track("D",120,"3B"),e=track("E");
  const inputs=[e,d,c,b,b,a];
  assert.match(mixPair(a,b).reason,/related keys/);
  assert.deepEqual(mixOrder(a,inputs).map(p=>p.track.name),["B","C","D"]);
  assert.equal(mixOrder(a,inputs,1).length,1);
  assert.equal(mixOrder(e,inputs).length,0);
  assert.deepEqual(inputs,[e,d,c,b,b,a]);
});
