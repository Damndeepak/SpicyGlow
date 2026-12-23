const test=require("node:test");
const assert=require("node:assert/strict");
const {strictM8tecMatch,artworkVariant,singlePublicArtworkMedia,resolveM8tec}=require("../spicy-glow.js");
const base="https://mvod.itunes.apple.com/itunes-assets/HLSMusic122/demo/master.m3u8";
const child=base.replace("master","small");
const file=base.replace("master.m3u8","clip.mp4");
const master="#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=349000,CODECS=\"avc1.64001f\",RESOLUTION=486x486\nsmall.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2200000,CODECS=\"avc1.64001f\",RESOLUTION=768x768\nbig.m3u8\n";
const variant="#EXTM3U\n#EXT-X-MAP:URI=\"clip.mp4\",BYTERANGE=\"800@0\"\n#EXTINF:2.8,\n#EXT-X-BYTERANGE:2000@800\nclip.mp4\n#EXTINF:2.8,\n#EXT-X-BYTERANGE:3000@2800\nclip.mp4\n#EXT-X-ENDLIST\n";
test("M8TEC accepts exact artist + album but rejects a fuzzy anniversary match or alternate asset origin",()=>{
  assert.equal(strictM8tecMatch({album:"LIVING THINGS",artist:"LINKIN PARK",url:base},"Linkin Park","Living Things"),base);
  assert.equal(strictM8tecMatch({album:"Wiped Out! (10th Anniversary Edition)",artist:"THE NEIGHBOURHOOD",url:base},"The Neighbourhood","Wiped Out!"),"");
  assert.equal(strictM8tecMatch({album:"Living Things",artist:"Linkin Park",url:base+"?auth=opaque"},"Linkin Park","Living Things"),"");
  assert.equal(strictM8tecMatch({album:"Living Things",artist:"Linkin Park",url:base.replace("mvod.itunes.apple.com","example.org")},"Linkin Park","Living Things"),"");
});
test("Apple master selects a bounded square AVC rendition and refuses a keyed playlist",()=>{
  assert.equal(artworkVariant(master,base,true),child);
  assert.equal(artworkVariant(master,base),base.replace("master","big"));
  assert.equal(artworkVariant(master.replace("#EXTM3U","#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES"),base),"");
});
test("media accepts a single public contiguous clear video and rejects discontinuities or protected playlists",()=>{
  assert.equal(singlePublicArtworkMedia(variant,child),file);
  for(const x of [variant.replace("3000@2800","3000@2900"),variant.replace("clip.mp4\n#EXT-X-ENDLIST","other.mp4\n#EXT-X-ENDLIST"),variant.replace("#EXTM3U","#EXTM3U\n#EXT-X-KEY:METHOD=AES-128"),variant.replace("#EXT-X-ENDLIST","")])assert.equal(singlePublicArtworkMedia(x,child),"");
});
test("requests no credentials, sends only album and artist, and stops after a fuzzy match",async()=>{
  const got=[];
  const fake=async(url,init)=>{
    got.push([url,init]);
    const payload=url.includes("/api/")?JSON.stringify({album:"LIVING THINGS",artist:"LINKIN PARK",url:base}):url===base?master:variant;
    return {ok:true,text:async()=>payload};
  };
  assert.equal(await resolveM8tec("Linkin Park","Living Things",true,undefined,fake),file);
  assert.equal(got.length,3);
  const q=new URL(got[0][0]);
  assert.deepEqual([...q.searchParams.entries()],[["artist","Linkin Park"],["album","Living Things"]]);
  assert.ok(got.every(([,o])=>o.credentials==="omit"&&o.redirect==="error"&&o.referrerPolicy==="no-referrer"));
  let calls=0;
  assert.equal(await resolveM8tec("The Neighbourhood","Wiped Out!",false,undefined,async()=>{calls++;return {ok:true,text:async()=>JSON.stringify({album:"Wiped Out! (10th Anniversary Edition)",artist:"The Neighbourhood",url:base})}}),"");
  assert.equal(calls,1);
});
test("Apple motion searches storefront locale, then US if needed; public fallback still works",async()=>{
  const {resolveAppleMotion}=require("../spicy-glow.js"),calls=[];
  const f=async raw=>{
    const u=new URL(raw);calls.push(u);
    if(u.host==="itunes.apple.com"){
      const found=u.searchParams.get("country")==="US";
      return {ok:true,text:async()=>JSON.stringify({results:found?[{artistName:"Artist",collectionName:"Album",collectionId:123456,collectionViewUrl:"https://music.apple.com/us/album/album/123456"}]:[]})};
    }
    return {ok:false,status:404};
  };
  assert.equal(await resolveAppleMotion("Artist","Album",false,undefined,f,"en-IN"),"");
  assert.deepEqual(calls.slice(0,2).map(u=>u.searchParams.get("country")),["IN","US"]);
  assert.equal(calls[2].searchParams.get("url"),"https://music.apple.com/us/album/album/123456");
  assert.equal(calls[3].searchParams.get("album"),"Album");
});
test("compatible artwork conversion waits while Canvas is moving, then resumes if needed",async()=>{
  const {mountAlbumMotion}=require("../spicy-glow.js");
  const originalFetch=global.fetch;
  let canConvert=false, conversions=0;
  const states=[],v={hidden:true,readyState:0,mediaKeys:null,canPlayType:()=>"",addEventListener(){},removeEventListener(){},play:async()=>{},pause(){},removeAttribute(){},load(){}};
  global.fetch=async raw=>{
    const url=String(raw);
    if(url.includes("itunes.apple.com/search"))return {ok:false,status:404};
    const text=url.includes("/api/")?JSON.stringify({album:"Album",artist:"Artist",url:base}):url===base?master:variant;
    return {ok:true,text:async()=>text};
  };
  const api=mountAlbumMotion(v,state=>states.push(state),async()=>{conversions++;return new Blob(["compatible"],{type:"video/webm"});},()=>canConvert);
  const item={uri:"spotify:track:AAAAAAAAAAAAAAAAAAAAAA",metadata:{album_title:"Album",artist_name:"Artist"}};
  try{
    api.step(item,true,true,true,1,false,true);api.step(item,true,true,true,1300,false,true);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(states.at(-1),"using-canvas");assert.equal(conversions,0);
    api.step(item,true,true,true,1600,false,true);
    assert.equal(conversions,0);
    canConvert=true;api.step(item,true,true,true,1800,false,true);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(conversions,1);assert.match(v.src,/^blob:/);
  }finally{api.close();global.fetch=originalFetch;}
});
