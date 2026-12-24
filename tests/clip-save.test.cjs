const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const src=fs.readFileSync(require("node:path").join(__dirname,"../spicy-glow.js"),"utf8");
const wiring=src.slice(src.indexOf('    let clipURL=""'),src.indexOf('    let active = true, mode'));
function setup({autoBlocked=false,withPickers=true,connected=true,fullscreen=true}={}){
  const controls=new Map(),downloads=[],writes=[],requests=[];
  const selector=(name)=>{
    if(!controls.has(name)){
      const node={hidden:false,textContent:"",attributes:new Map(),value:"",options:[],download:"",listeners:{},
        setAttribute(k,v){this.attributes.set(k,v)},removeAttribute(k){this.attributes.delete(k);delete this[k]},
        pause(){},click(){requests.push(this.href);if(!autoBlocked)downloads.push(this.href)}};
      controls.set(name,node);
    }
    return controls.get(name);
  };
  let badSize=false;
  const file=(name,kind)=>{
    let saved;
    return {name,getFile:async()=>({size:badSize?0:saved.size}),createWritable:async()=>{
      let payload;
      return {write:async blob=>{payload=blob},close:async()=>{saved=payload;writes.push({name,kind,payload})},abort:async()=>{}};
    }};
  };
  let permission="granted",savedHandle=null,options={},rec;
  const window=withPickers?{
    showDirectoryPicker:async args=>{options.dir=args;return {name:"Downloads",queryPermission:async()=>permission,getFileHandle:async name=>file(name,"direct")}},
    showSaveFilePicker:async args=>{options.file=args;return file(args.suggestedName,"picker")}
  }:{};
  const host={},document={listeners:{},fullscreenElement:fullscreen?host:null};
  let shareCalls=0, captureCalls=0;
  vm.runInNewContext(wiring,{
    $:selector,window,document,URL,clipFPS:require("../spicy-glow.js").clipFPS,setTimeout:()=>0,clearTimeout(){},clipFolderPreference:()=>({get:async()=>savedHandle,set:async handle=>{savedHandle=handle}}),
    listen:(node,event,fn)=>{node.listeners[event]=fn;},makeClipShare:()=>({
      live(){return connected;},async connect(){shareCalls++;connected=true;},
      disconnect(){connected=false;}
    }),makeClipRecorder:args=>{rec=args;return {save(){captureCalls++;throw Error("Test capture failed");}};},
    stage:{},host,P:{data:{item:{uri:"spotify:track:0123456789012345678901"}}},active:true,
    navigator:{mediaDevices:{getDisplayMedia(){}}},enterFullscreen:async()=>{document.fullscreenElement=host;return true;},msNow:()=>0,playing:()=>true,seek(){},clipBounds:()=>[0,4500],clipTime:()=>0,total:()=>5000
  });
  const blob=new Blob([Buffer.from("sample video")],{type:"video/mp4"});
  return {selector,downloads,requests,writes,options,blob,
    calls:()=>[shareCalls,captureCalls],setPermission(p){permission=p},setBadSize(){badSize=true},getHandle:()=>savedHandle,
    async exportClip(){await rec.onDone(blob,0,4500,"720-vertical",60,"Test","Demo")},
    async click(name){await selector(name).listeners.click()}
  };
}
test("default keeps a real URL and prompts for manual save if automatic download was blocked",async()=>{
  const app=setup({autoBlocked:true});
  assert.equal(app.selector(".clip-folder-name").textContent,"Save to: default Downloads");
  await app.exportClip();
  assert.equal(app.requests.length,1);
  assert.equal(app.downloads.length,0);
  assert.equal(app.selector(".clip-download").href,app.selector(".clip-encoded-preview").src);
  assert.match(app.selector(".clip-status").textContent,/Download requested/);
  await app.click(".clip-save");
  assert.equal(app.options.file.startIn,"downloads");
  assert.equal(app.writes[0].payload,app.blob);
  assert.match(app.selector(".clip-status").textContent,/^Saved .*\.mp4/);
});
test("permission-based Downloads write, then fallback on lost permission without deleting last export",async()=>{
  const app=setup();
  await app.click(".clip-folder");
  assert.equal(app.options.dir.startIn,"downloads");
  assert.equal(app.getHandle().name,"Downloads");
  assert.equal(app.selector(".clip-folder").hidden,true);
  await app.exportClip();
  assert.equal(app.writes[0].kind,"direct");
  assert.equal(app.writes[0].payload,app.blob);
  assert.equal(app.requests.length,0);
  app.setPermission("denied");
  await app.exportClip();
  assert.equal(app.downloads.length,1);
  assert.equal(app.selector(".clip-folder").hidden,false);
  const url=app.selector(".clip-download").href;
  await app.click(".clip-go");
  assert.equal(app.selector(".clip-status").textContent,"Test capture failed");
  assert.equal(app.selector(".clip-download").href,url);
  await app.click(".clip-default-folder");
  assert.equal(app.getHandle(),null);
});
test("an extension host with no native pickers can still request a normal download",async()=>{
 const app=setup({withPickers:false});
 await app.exportClip();
 assert.equal(app.selector(".clip-save").hidden,false);
 assert.equal(app.selector(".clip-folder").hidden,true);
 assert.equal(app.downloads.length,1);
});

test("choosing Downloads after preview saves that clip and only shows success after size verification",async()=>{
  const app=setup({autoBlocked:true});
  await app.exportClip();
  assert.equal(app.selector(".clip-saved-toast").textContent,"");
  await app.click(".clip-folder");
  assert.equal(app.writes[0].payload,app.blob);
  assert.match(app.selector(".clip-saved-toast").textContent,/^Saved to Downloads: .*\.mp4$/);
  const bad=setup({autoBlocked:true});
  await bad.exportClip();bad.setBadSize();
  await bad.click(".clip-folder");
  assert.equal(bad.selector(".clip-saved-toast").textContent,"");
  assert.match(bad.selector(".clip-status").textContent,/Could not save/);
});

test("Capture Clip only shares once and preserves consent if the picker leaves fullscreen",async()=>{
 const app=setup({connected:false,fullscreen:false});
 await app.click(".clip-go");
 assert.deepEqual(app.calls(),[1,0]);
 assert.match(app.selector(".clip-status").textContent,/Fullscreen & capture/);
 await app.click(".clip-go");
 assert.deepEqual(app.calls(),[1,1]);
});
test("Capture Clip can proceed on its first click if the picker preserves fullscreen",async()=>{
 const app=setup({connected:false});
 await app.click(".clip-go");
 assert.deepEqual(app.calls(),[1,1]);
});
