// Optional browser checks. Requires playwright-core and Chrome, with no Spotify login.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const { resolve } = require("node:path");
const { mkdirSync } = require("node:fs");

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ?
    { executablePath:process.env.CHROME_PATH } : { channel:"chrome" });
  try {
    const errors = [];
    const page = await browser.newPage({viewport:{width:1280,height:800}, reducedMotion:"no-preference"});
    page.on("pageerror", error => { errors.push(error.message); console.error(error); });
    await page.route(/^https?:/, route => route.abort());
    await page.goto(pathToFileURL(resolve(__dirname,"../demo/index.html")).href);
    const visible = css => page.locator(css).first().waitFor({state:"visible",timeout:5500});
    const shot = async name => {
      if (!process.env.CAPTURE_DIR) return;
      mkdirSync(process.env.CAPTURE_DIR,{recursive:true});
      await page.screenshot({path:resolve(process.env.CAPTURE_DIR, name + ".jpg"),quality:88});
    };
    const seek = t => page.evaluate(ms => window.Spicetify.Player.seek(ms),t);
    await visible(".stage.live");
    await page.keyboard.press("Space");
    assert.equal(await page.evaluate(() => window.Spicetify.Player.isPlaying()),false);
    // Measure the actual outgoing bounds before and at the handoff.
    await seek(1600);
    await visible(".bubble.in.current");
    const handoff=await page.evaluate(async()=>{
      const root=document.querySelector("#spicy-glow").shadowRoot;
      const old=root.querySelector(".bubble.in.current").getBoundingClientRect();
      window.Spicetify.Player.togglePlay();
      const deadline=performance.now()+3000;
      while(!root.querySelector(".bubble.out.current")&&performance.now()<deadline)
        await new Promise(requestAnimationFrame);
      const prior=root.querySelector(".bubble.in.prior");
      const move=prior.getAnimations().find(a=>a.effect.getKeyframes()[0].transform);
      const arrival=root.querySelector(".bubble.out.current").getAnimations()[0];
      const duration=move.effect.getTiming().duration;
      move.pause();
      const poses=[0,1/30,.5,.99].map(f=>{
        move.currentTime=f*duration;
        const rect=prior.getBoundingClientRect();
        return [rect.top-old.top,rect.width-old.width];
      });
      move.finish();
      window.Spicetify.Player.togglePlay();
      return {poses,duration,entry:arrival.effect.getTiming().duration};
    });
    assert.equal(handoff.duration,handoff.entry);
    assert.ok(handoff.poses[0].every(delta=>Math.abs(delta)<1));
    assert.ok(handoff.poses[1][0]>-5);
    assert.ok(handoff.poses.every(([y],i,a)=>!i||y<a[i-1][0]));
    await seek(4800);
    await visible(".bubble.in.prior");
    await visible(".bubble.out.current");
    await visible(".art");
    await page.waitForFunction(() => document.querySelector("#spicy-glow").shadowRoot.querySelector(".art").naturalWidth > 0);
    await page.waitForTimeout(1900);
    await shot("conversation");
    // Cross the line boundary in playback. Seeking straight to the map
    // skips the outgoing animation and can hide transition-only errors.
    await seek(4680);
    await page.waitForTimeout(200);
    await page.keyboard.press("Space");
    await visible(".map.current .pin");
    await page.waitForTimeout(650);
    assert.equal(await page.locator(".departing").count(),0);
    assert.equal(await page.locator(".conversation .prior").count(),0);
    await page.keyboard.press("Space");
    await seek(8090);
    await visible(".map.current .pin");
    await shot("map");
    await seek(10900);
    await visible(".map.prior");
    await visible(".out.current");
    await shot("reply");
    for (const [width,height] of [[1920,1080],[1366,768],[800,600],[393,852]]) {
      await page.setViewportSize({width,height});
      await page.waitForTimeout(110);
      const layout = await page.evaluate(() => {
        const root = document.querySelector("#spicy-glow").shadowRoot;
        const rect = sel => root.querySelector(sel).getBoundingClientRect();
        const c = rect(".conversation"), rail = rect(".rail"), clock = rect(".clock");
        return {top:c.top, bottom:c.bottom, left:c.left, right:c.right, clock:clock.bottom,
          clear:rail.right < c.left || rail.top > c.bottom};
      });
      console.log(width,height,layout);
      assert.ok(layout.left >= 0 && layout.right <= width && layout.bottom <= height);
      assert.ok(layout.clock <= layout.top && layout.clear);
    }
    await page.setViewportSize({width:1280,height:800});
    await page.locator(".settings-toggle").click();
    await visible(".panel");
    assert.equal(await page.locator(".settings-toggle").getAttribute("aria-expanded"),"true");
    const toggleGroup=name=>page.getByText(name,{exact:true}).click();
    const checkFit=async css=>{
      const result=await page.locator(css).evaluate(el=>({
        width:el.scrollWidth-el.clientWidth,
        bottom:el.getBoundingClientRect().bottom-window.innerHeight
      }));
      assert.ok(result.width<=1&&result.bottom<=1,JSON.stringify(result));
    };
    assert.equal(await page.locator(".settings-quick [data-opt]").count(),4);
    assert.equal(await page.locator(".settings-group[open]").count(),0);
    assert.equal(await page.locator("[data-opt=renderMode]").isVisible(),false);
    assert.equal(await page.locator(".panel [data-do=dismiss]").evaluate(el=>el.matches(":focus")),true);
    await page.keyboard.press("Tab");
    assert.equal(await page.locator("[data-opt=theme]").evaluate(el=>el.matches(":focus")),true);
    await shot("basic");
    await page.setViewportSize({width:320,height:568});
    assert.ok((await page.locator(".tools").boundingBox()).x>=0);
    for(const title of ["Lyrics & timing","Cover art","Glow colour & speed","Export a clip","Advanced"]){
      await toggleGroup(title);
      await checkFit(".panel");
      await toggleGroup(title);
    }
    await toggleGroup("Cover art");
    const card=page.locator(".settings-group[open]");
    assert.notEqual(await card.evaluate(el=>getComputedStyle(el).borderColor),
      await page.locator(".settings-group:not([open])").first().evaluate(el=>getComputedStyle(el).borderColor));
    assert.equal(await card.evaluate(el=>getComputedStyle(el).backdropFilter),"none");
    assert.equal(await page.locator(".colour-mesh").isVisible(),false);
    await page.locator("[data-opt=mesh]").check();
    assert.equal(await page.locator(".colour-mesh").evaluate(el=>getComputedStyle(el).animationName),"mesh-drift");
    assert.ok(await page.locator(".art-now").textContent());
    await page.locator("[data-opt=mesh]").uncheck();
    await toggleGroup("Cover videos & privacy");
    await checkFit(".panel");
    await toggleGroup("Cover art");
    await page.setViewportSize({width:1280,height:800});
    await page.locator("select[data-opt=mode]").selectOption("chat");
    await visible(".bubble.in.prior");
    assert.equal(await page.locator(".notch").count(),0);
    await page.locator("[data-opt=timeline]").uncheck();
    assert.equal(await page.locator(".seek").isVisible(),false);
    assert.equal(await page.locator(".rail").isVisible(),true);
    assert.equal(await page.locator("[data-opt=coverBlur]").count(),0);
    assert.equal(await page.locator("img.back").count(),0);
    assert.equal(await page.locator(".canvas-mirror").isVisible(),false);
    assert.equal(await page.locator("[data-opt=m8Fallback]").isChecked(),false);
    assert.equal(await page.locator("[data-opt=canvasFrame]").inputValue(),"top");
    const theme = page.locator("[data-opt=theme]");
    const artSrc = await page.locator(".art").getAttribute("src");
    assert.equal(await theme.inputValue(),"original");
    await theme.selectOption("mono");
    assert.equal(await page.locator(".stage").getAttribute("data-theme"),"mono");
    assert.equal(await page.locator(".art").getAttribute("src"),artSrc);
    assert.equal(await page.locator(".art").evaluate(el=>getComputedStyle(el).filter),"none");
    assert.equal(await page.locator(".art").evaluate(el=>getComputedStyle(el).maskImage),"none");
    const covers = page.locator("video.cover-video");
    assert.ok(await covers.count() > 0);
    assert.ok(await covers.evaluateAll(nodes=>nodes.every(el=>getComputedStyle(el).maskImage==="none")));
    const reflection = await page.locator(".wall").evaluate(el=>{
      const style=getComputedStyle(el,"::after");
      return {opacity:style.opacity,background:style.backgroundImage};
    });
    assert.deepEqual(reflection,{opacity:"0",background:"none"});
    assert.equal(await page.locator(".shade").evaluate(el=>getComputedStyle(el).backgroundImage),"none");
    assert.equal(await page.locator(".panel").evaluate(el=>getComputedStyle(el).backdropFilter),"none");
    assert.ok(await covers.evaluateAll(nodes=>nodes.every(el=>getComputedStyle(el).filter==="none")));
    await theme.selectOption("original");
    const neonColour=page.locator("select[data-opt=bezelAccent]");
    assert.equal(await neonColour.isVisible(),false);
    await page.getByText("Glow colour & speed",{exact:true}).click();
    assert.equal(await neonColour.isVisible(),true);
    await neonColour.selectOption("mix");
    await page.locator("[data-opt=neonPair]").selectOption("custom");
    assert.equal(await page.locator("[data-opt=neonA]").isVisible(),true);
    assert.equal(await page.locator("[data-opt=neonB]").isVisible(),true);
    await neonColour.selectOption("art");
    assert.equal(await page.locator(".stage").getAttribute("data-theme"),"original");
    assert.equal(await page.locator(".edge, .edge-side, .edge-wheel").count(),0);
    assert.equal(await page.locator("[data-opt=neonMotion]").count(),0);
    assert.equal(await page.locator(".v11-bezel").count(),1);
    const haze=page.locator(".heat-edge"), artHaze=page.locator(".heat-art");
    await toggleGroup("Advanced");
    await visible("[data-opt=renderMode]");
    await toggleGroup("Playback details");
    await visible(".render-mode-note");
    assert.equal(await page.locator(".stage").getAttribute("data-render-mode"),"auto");
    assert.match(await page.locator(".panel header").textContent(),/preview\.17/);
    const raster=await page.locator(".v11-bezel").evaluate(el=>({width:el.width,layout:el.clientWidth,renderer:el.dataset.renderer,mask:getComputedStyle(el).maskImage}));
    assert.ok(raster.width<=Math.ceil(raster.layout*.65));
    if(raster.renderer==="webgl")assert.equal(raster.mask,"none");
    assert.equal(await artHaze.evaluate(el=>getComputedStyle(el).backdropFilter),"none");
    await page.locator("[data-opt=renderMode]").selectOption("full");
    assert.equal(await page.locator("[data-opt=heatShimmer]").isChecked(),true);
    await visible(".heat-edge");
    await visible(".heat-art");
    assert.equal(await haze.evaluate(el=>getComputedStyle(el).backdropFilter),"blur(1.75px)");
    assert.equal(await artHaze.evaluate(el=>getComputedStyle(el).backdropFilter),"blur(2.1px)");
    assert.equal(await haze.evaluate(el=>getComputedStyle(el,"::after").content),"none");
    assert.equal(await artHaze.evaluate(el=>getComputedStyle(el,"::after").backgroundImage),"none");
    const first=await artHaze.evaluate(el=>el.style.transform);
    await seek(6100);
    await page.waitForFunction(transform=>document.querySelector("#spicy-glow").shadowRoot.querySelector(".heat-art").style.transform!==transform,first);
    await shot("heat-shimmer");
    await seek(10900);
    await page.locator("[data-opt=renderMode]").selectOption("light");
    await page.waitForFunction(()=>document.querySelector("#spicy-glow").shadowRoot.querySelector(".heat-edge").dataset.heatQuality==="light");
    assert.equal(await artHaze.isVisible(),true);
    assert.equal(await artHaze.evaluate(el=>getComputedStyle(el).backdropFilter),"none");
    await page.locator("[data-opt=renderMode]").selectOption("auto");
    await toggleGroup("Glow colour & speed");
    assert.equal(await page.locator(".settings-group[open]").count(),1);
    assert.equal(await page.locator("[data-opt=renderMode]").isVisible(),false);
    await page.locator("[data-opt=heatShimmer]").uncheck();
    assert.equal(await haze.isVisible(),false);
    assert.equal(await artHaze.isVisible(),false);
    await page.locator("[data-opt=heatShimmer]").check();
    await visible(".heat-edge");
    await page.locator("[data-opt=neonEnabled]").uncheck();
    assert.equal(await page.locator(".v11-bezel").isVisible(),false);
    assert.equal(await haze.isVisible(),false);
    assert.equal(await artHaze.isVisible(),false);
    await page.locator("[data-opt=neonEnabled]").check();
    assert.equal(await page.locator("[data-opt=lyricAnimation]").count(),0);
    assert.equal(await page.locator("[data-opt=lyricMotion]").isChecked(),true);
    await page.getByText("Lyrics & timing",{exact:true}).click();
    const timing=page.getByRole("slider",{name:"Lyric timing"});
    const widthControl=page.locator("[data-opt=lyricWidth]");
    const slide=async (input,value)=>input.evaluate((el,v)=>{el.value=String(v);el.dispatchEvent(new Event("input",{bubbles:true}));},value);
    await slide(timing,350);
    await slide(widthControl,93);
    await page.getByRole("button",{name:"Save for this song"}).click();
    assert.equal(await page.locator(".song-lyrics-status").innerText(),"Saved timing and width for this song.");
    const changeSong=async uri=>page.evaluate(value=>{
      const p=window.Spicetify.Player;p.data.item={...p.data.item,uri:value};
    },uri);
    await changeSong("spotify:track:abcdefghijklmnopqrstuv");
    await page.waitForFunction(()=>document.querySelector("#spicy-glow").shadowRoot.querySelector(".sync-value").textContent==="0 ms");
    assert.equal(await widthControl.inputValue(),"100");
    await slide(timing,-200);
    await changeSong("spotify:track:0123456789012345678901");
    await page.waitForFunction(()=>document.querySelector("#spicy-glow").shadowRoot.querySelector(".sync-value").textContent==="+350 ms");
    assert.equal(await widthControl.inputValue(),"93");
    await page.getByRole("button",{name:"Use default for this song"}).click();
    assert.equal(await timing.inputValue(),"0");
    assert.equal(await widthControl.inputValue(),"100");
    await toggleGroup("Find or import lyrics");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"),page.getByRole("button",{name:"Open lyrics file"}).click()]);
    await chooser.setFiles({name:"sample.lrc",mimeType:"text/plain",
      buffer:Buffer.from("[00:00]<00:00>Hello <00:02>world\n[00:08]End")});
    await seek(900);
    await page.waitForFunction(() => {
      const root=document.querySelector("#spicy-glow").shadowRoot;
      const words=root.querySelectorAll(".kinetic-word.read");
      return root.querySelector(".source").textContent.includes("Local LRC") && words.length===1 && words[0].textContent.trim()==="Hello";
    });
    await seek(1700);
    await page.waitForFunction(() => document.querySelector("#spicy-glow").shadowRoot.querySelectorAll(".kinetic-word.read").length === 1);
    await page.evaluate(()=>window.Spicetify.Player.togglePlay());
    await page.waitForFunction(()=>{
      const root=document.querySelector("#spicy-glow").shadowRoot;
      const word=[...root.querySelectorAll(".kinetic-word")].find(el=>el.textContent.trim()==="world");
      return word?.getAnimations().some(anim=>anim.effect.getKeyframes().some(frame=>frame.transform?.includes("0.34em")));
    });
    await page.evaluate(()=>window.Spicetify.Player.togglePlay());
    await seek(2600);
    await page.waitForFunction(() => document.querySelector("#spicy-glow").shadowRoot.querySelectorAll(".kinetic-word.read").length === 2);
    await seek(30);
    await page.waitForFunction(() => document.querySelector("#spicy-glow").shadowRoot.querySelectorAll(".kinetic-word.read").length === 1);
    assert.equal(await page.locator(".panel").isVisible(),false);
    await page.keyboard.press("s");
    await visible(".panel");
    await page.locator("[data-opt=lyricMotion]").uncheck();
    await page.waitForFunction(() => document.querySelector("#spicy-glow").shadowRoot.querySelectorAll(".kinetic-word.read").length === 2);
    await page.locator("[data-opt=lyricMotion]").check();
    await page.waitForFunction(() => document.querySelector("#spicy-glow").shadowRoot.querySelectorAll(".kinetic-word.read").length === 1);
    await page.locator("[data-opt=karaoke]").check();
    await page.evaluate(()=>{
      const s=window.Spicetify,read=s.CosmosAsync.get;
      window.lyricReads=0;
      s.CosmosAsync.get=(...args)=>{window.lyricReads++;return read(...args);};
    });
    await page.locator("[data-opt=fileOnly]").check();
    assert.equal(await page.locator("[data-opt=lrclib]").isDisabled(),true);
    const [ttml]=await Promise.all([page.waitForEvent("filechooser"),page.getByRole("button",{name:"Open lyrics file"}).click()]);
    await ttml.setFiles({name:"fixture.ttml",mimeType:"application/xml",
      buffer:Buffer.from('<tt xmlns="http://www.w3.org/ns/ttml" xmlns:m="http://www.w3.org/ns/ttml#metadata"><body><div><p begin="00:00.00" end="4s"><span begin="0s">Test </span><span begin="2s" end="2.8s">two</span><span m:role="x-bg" begin="1s" end="3s">Echo</span></p><p begin="4s">Line only</p></div></body></tt>')});
    await seek(2200);
    await visible(".voice-line");
    assert.equal(await page.locator(".singing").textContent(),"two");
    assert.equal(await page.locator(".voice-line").textContent(),"Echo");
    await seek(3200);
    await page.waitForFunction(()=>{
      const root=document.querySelector("#spicy-glow").shadowRoot;
      return !root.querySelector(".singing")&&root.querySelector(".voice-line")?.style.visibility==="hidden";
    });
    await seek(5000);
    await page.waitForFunction(()=>{
      const r=document.querySelector("#spicy-glow").shadowRoot;
      return r.querySelector(".current")?.textContent.includes("Line only")&&!r.querySelector(".singing");
    });
    await changeSong("spotify:track:"+"Y".repeat(22));
    await visible(".fallback");
    await changeSong("spotify:track:0123456789012345678901");
    await seek(2200);
    await visible(".voice-line");
    await page.keyboard.press("s");
    assert.equal(await page.evaluate(()=>window.lyricReads),0);
    await page.locator("[data-opt=fileOnly]").uncheck();
    await page.locator("[data-opt=karaoke]").uncheck();
    await page.getByText("Export a clip",{exact:true}).click();
    await visible(".clip-go");
    assert.equal(await page.locator(".clip-go").textContent(),"Start recording");
    assert.equal(await page.locator(".clip-fps").isVisible(),false);
    await shot("export");
    await page.evaluate(()=>{
      window.testPickerCalls=0;
      navigator.mediaDevices.getDisplayMedia=async()=>{
        window.testPickerCalls++;
        throw new DOMException("Cancelled","NotAllowedError");
      };
    });
    await page.locator(".clip-go").click();
    assert.match(await page.locator(".clip-status").innerText(),/cancelled or unavailable/);
    assert.equal(await page.evaluate(()=>window.testPickerCalls),1);
    assert.equal(await page.locator(".clip-format").isVisible(),false);
    await page.getByText("Quality, format & save folder",{exact:true}).click();
    assert.equal(await page.locator(".clip-format").inputValue(),"phone");
    assert.equal(await page.locator(".clip-fps").inputValue(),"30");
    assert.equal(await page.locator(".clip-size").inputValue(),"1080-vertical");
    await page.setViewportSize({width:320,height:568});
    await checkFit(".panel");
    await page.setViewportSize({width:1280,height:800});
    await page.getByRole("button",{name:"720p / 60 FPS",exact:true}).click();
    assert.equal(await page.locator(".clip-size").inputValue(),"720-vertical");
    assert.equal(await page.locator(".clip-fps").inputValue(),"60");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".panel").isVisible(),false);
    await page.evaluate(() => {
      const s = window.Spicetify;
      s.CosmosAsync.get = async () => null;
      s.Player.data.item = {uri:"spotify:track:abcdefghijklmnopqrstuv",metadata:{title:"<b>Plain text</b>"}};
    });
    await visible(".fallback");
    assert.equal(await page.locator(".fallback .title").innerText(),"<b>Plain text</b>");
    assert.equal(await page.locator(".fallback b").count(),0);
    await page.locator(".fallback button").click();
    await visible(".lyric-files [data-do=import]");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#spicy-glow").count(),0);
    await page.keyboard.press("Control+Alt+KeyL");
    await visible("#spicy-glow");
    assert.equal(await page.locator(".notch").count(),0);
    assert.equal(await page.locator(".seek").isVisible(),false);
    await page.keyboard.press("Control+Alt+KeyL");
    assert.equal(await page.locator("#spicy-glow").count(),0);
    // Remount with existing preferences. Opening the groups must not rewrite them.
    const saved=await page.evaluate(()=>localStorage.getItem("spicyGlow.settings.v1"));
    await page.keyboard.press("Control+Alt+KeyL");
    await visible("#spicy-glow");
    await page.keyboard.press("s");
    await visible(".panel");
    assert.equal(await page.locator("[data-opt=mode]").inputValue(),"chat");
    assert.equal(await page.locator("[data-opt=timeline]").isChecked(),false);
    await toggleGroup("Advanced");
    assert.equal(await page.evaluate(()=>localStorage.getItem("spicyGlow.settings.v1")),saved);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+Alt+KeyL");
    // Silent Mix Studio fixtures. Never invoke Spotify playback or mutation APIs.
    await page.keyboard.press("Control+Alt+KeyL");
    await visible(".mix-toggle");
    const mix=selector=>page.locator(".mix-studio "+selector);
    await page.locator(".mix-toggle").click();
    await visible(".mix-studio");
    assert.match(await mix(".mix-playlist").textContent(),/No playlist/);
    assert.equal(await mix(".mix-open").isDisabled(),true);
    assert.equal(await mix('[data-do="mix-load"]').isDisabled(),true);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".mix-studio").isVisible(),false);
    await page.evaluate(()=>{
      const s=window.Spicetify;
      const make=(letter,bpm,key)=>({uri:"spotify:track:"+letter.repeat(22),metadata:{title:letter,bpm,key}});
      window.mixCalls=[];window.mixReads=0;
      s.Player.data.context={uri:"spotify:playlist:"+"P".repeat(22),metadata:{context_description:"Demo playlist"}};
      s.Player.data.item=make("A",105,"10A");
      s.Queue={nextTracks:[{contextTrack:make("C",137,"4B")},{contextTrack:make("B",106,"11A")}]};
      s.Platform={History:{location:{pathname:"/home"},push:path=>window.mixCalls.push(path)},
        PlaylistAPI:{getContents:async uri=>{
          window.mixReads++;
          return {items:[make("A",105,"10A"),make("B",106,"11A"),make("C",137,"4B")]};
        }}};
    });
    await page.locator(".mix-toggle").click();
    assert.equal(await mix(".mix-next").textContent(),"C");
    assert.equal(await mix(".mix-list span").first().textContent(),"B");
    assert.equal(await page.evaluate(()=>window.mixReads),0);
    await mix('[data-do="mix-load"]').click();
    assert.match(await mix(".mix-status").textContent(),/Loaded playlist/);
    await mix(".mix-compare").selectOption({label:"C"});
    assert.match(await mix(".mix-match").textContent(),/32 BPM apart/);
    assert.deepEqual(await page.evaluate(()=>window.mixCalls),[]);
    await page.setViewportSize({width:320,height:568});
    await mix("summary").click();
    assert.match(await mix("details").textContent(),/Edit → Smart Reorder/);
    await checkFit(".mix-studio");
    await page.setViewportSize({width:1280,height:800});
    await shot("mix-studio");
    await page.evaluate(()=>{
      window.Spicetify.Platform.PlaylistAPI.getContents=()=>new Promise(resolve=>window.finishRead=resolve);
    });
    await mix('[data-do="mix-load"]').click();
    await page.keyboard.press("Escape");
    await page.evaluate(()=>window.finishRead({items:[window.Spicetify.Player.data.item]}));
    await page.locator(".mix-toggle").click();
    assert.match(await mix(".mix-status").textContent(),/Queue snapshot/);
    await page.evaluate(()=>{
      const later=window.setTimeout;
      window.setTimeout=(fn,delay,...args)=>later(fn,delay===12000?1:delay,...args);
    });
    await mix('[data-do="mix-load"]').click();
    await mix(".mix-status").filter({hasText:"Can’t load song details"}).waitFor({timeout:1500});
    assert.equal(await mix('[data-do="mix-load"]').isEnabled(),true);
    await page.evaluate(()=>{window.Spicetify.Platform.PlaylistAPI.getContents=async()=>{throw Error("unavailable");};});
    await mix('[data-do="mix-load"]').click();
    assert.match(await mix(".mix-status").textContent(),/Can’t load song details/);
    await mix('[data-do="mix-refresh"]').click();

    await mix(".mix-open").click();
    assert.deepEqual(await page.evaluate(()=>window.mixCalls),["/playlist/"+"P".repeat(22)]);
    assert.equal(await page.locator("#spicy-glow").count(),0);
    await page.evaluate(()=>{
      window.Spicetify.Platform.History.location.pathname=window.mixCalls[0];
      const main=document.querySelector("main");
      for(const [letter,info] of [["X","105 BPM · 10A"],["Y","106 BPM · 11A"]]){
        const row=document.createElement("div");
        row.dataset.testid="tracklist-row";
        const a=document.createElement("a");a.href="/track/"+letter.repeat(22);a.textContent=letter;
        const cell=document.createElement("span");cell.setAttribute("role","gridcell");cell.textContent=info;
        row.append(a,cell);main.append(row);
      }
      const button=document.createElement("button");
      button.textContent="Smart Reorder";button.id="native-reorder";
      button.onclick=()=>window.mixCalls.push("unexpected");
      document.querySelector("main").append(button);
    });
    await page.keyboard.press("Control+Alt+KeyL");
    await page.locator(".mix-toggle").click();
    assert.match(await mix(".mix-status").textContent(),/Visible playlist rows/);
    assert.match(await mix(".mix-match").textContent(),/related keys/);
    assert.match(await mix(".mix-native").textContent(),/Smart Reorder control detected/);
    await mix(".mix-open").click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),"native-reorder");
    assert.equal(await page.evaluate(()=>window.mixCalls.length),1);
    assert.deepEqual(errors,[]);
    // Simulate an unresponsive provider while remounting via the player shortcut.
    const cleanup=await page.evaluate(async () => {
      const s=window.Spicetify,p=s.Player, timers=new Set(), listeners=new Map();
      let reads=0,requests=0;
      const add=p.addEventListener,remove=p.removeEventListener;
      p.addEventListener=(name,fn)=>{
        if(!listeners.has(name))listeners.set(name,new Set());
        listeners.get(name).add(fn);add(name,fn);
      };
      p.removeEventListener=(name,fn)=>{listeners.get(name)?.delete(fn);remove(name,fn);};
      Object.defineProperty(s,"Queue",{configurable:true,get(){reads++;return {};}});
      s.CosmosAsync.get=()=>{requests++;return new Promise(()=>{});};
      const later=window.setTimeout,clear=window.clearTimeout;
      window.setTimeout=(fn,delay,...args)=>{
        const id=later(fn,delay,...args);
        if(delay===5800)timers.add(id);
        return id;
      };
      window.clearTimeout=id=>{timers.delete(id);clear(id);};
      const toggle=()=>window.dispatchEvent(new KeyboardEvent("keydown",{ctrlKey:true,altKey:true,code:"KeyL",key:"l"}));
      for(let i=0;i<12;i++){
        toggle();
        if(!document.querySelector("#spicy-glow"))throw Error("Failed to open player");
        p.data.item={uri:"spotify:track:"+String(i+1).padStart(22,"0"),metadata:{title:"Fixture"}};
        for(const fn of listeners.get("songchange"))fn();
        for(const value of [true,false]){
          Object.defineProperty(document,"hidden",{value,configurable:true});
          document.dispatchEvent(new Event("visibilitychange"));
        }
        toggle();
        if(document.querySelector("#spicy-glow"))throw Error("Failed to close player");
        await new Promise(resolve=>later(resolve,0));
      }
      return {requests,reads,pending:timers.size,listeners:[...listeners.values()].reduce((n,set)=>n+set.size,0)};
    });
    assert.deepEqual(cleanup,{requests:24,reads:0,pending:0,listeners:0});
    assert.deepEqual(errors,[]);
    console.log("Browser checks passed");
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });

