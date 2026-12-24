const {test}=require("node:test"),assert=require("node:assert/strict");
const {lyricSongStore,lyricPrefs}=require("../spicy-glow.js");
const a="spotify:track:0123456789012345678901", b="spotify:track:abcdefghijklmnopqrstuv";
test("song timing and appearance persist independently across restarts, including a zero offset",()=>{
 let saved; const storage={getItem:()=>saved,setItem:(k,value)=>{saved=value;}};
 const settings=lyricSongStore(storage);
 assert.equal(settings.save(a,lyricPrefs(-650,93)),true);
 assert.equal(settings.save(b,lyricPrefs(0,110)),true);
 assert.equal(settings.save("spotify:episode:0123456789012345678901",lyricPrefs(500,120)),false);
 const again=lyricSongStore(storage);
 assert.deepEqual(again.get(a),{offset:-650,lyricWidth:93});
 assert.deepEqual(again.get(b),{offset:0,lyricWidth:110});
 assert.equal(again.clear(a),true);
 assert.equal(lyricSongStore(storage).get(a),null);
 assert.deepEqual(lyricSongStore(storage).get(b),{offset:0,lyricWidth:110});
});
test("corrupt and unsupported storage never report a successful save or leak timing across songs",()=>{
 const store=lyricSongStore({getItem:()=>"invalid",setItem:()=>{throw Error("full");}});
 assert.equal(store.get(a),null);
 assert.equal(store.save(a,{offset:550,lyricWidth:120}),false);
 assert.equal(store.get(a),null);
 const bad=lyricSongStore({getItem:()=>JSON.stringify([[a,{offset:20000,lyricWidth:20}],[b,{offset:"250",lyricWidth:100}]])});
 assert.deepEqual(bad.get(a),{offset:2500,lyricWidth:85});
 assert.equal(bad.get(b),null);
});
