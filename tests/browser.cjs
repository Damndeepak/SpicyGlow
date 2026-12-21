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
    await visible(".stage.mini");
    await visible(".stage.wide");
    await visible(".stage.live");
    await page.keyboard.press("Space");
    assert.equal(await page.evaluate(() => window.Spicetify.Player.isPlaying()),false);
    await seek(4800);
    await visible(".bubble.in.prior");
    await visible(".bubble.out.current");
    await visible(".art");
    await page.waitForFunction(() => document.querySelector("#spicy-glow").shadowRoot.querySelector(".art").naturalWidth > 0);
    await page.waitForTimeout(1900);
    await shot("conversation");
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
    await page.keyboard.press("s");
    await visible(".panel");
    await page.locator("select[data-opt=mode]").selectOption("chat");
    await visible(".bubble.in.prior");
    assert.equal(await page.locator(".notch").count(),0);
    await page.locator("[data-opt=timeline]").uncheck();
    assert.equal(await page.locator(".seek").isVisible(),false);
    assert.equal(await page.locator(".rail").isVisible(),true);
    assert.equal(await page.locator("[data-opt=coverBlur]").count(),0);
    assert.equal(await page.locator("img.back").count(),0);
    assert.equal(await page.locator(".canvas-mirror").isVisible(),false);
    assert.equal(await page.locator("[data-opt=m8Fallback]").isChecked(),true);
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
    const neonColour=page.locator(".settings-quick select[data-opt=bezelAccent]");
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
    await page.locator("[data-opt=neonEnabled]").uncheck();
    assert.equal(await page.locator(".v11-bezel").isVisible(),false);
    await page.locator("[data-opt=neonEnabled]").check();
    assert.equal(await page.locator("[data-opt=lyricAnimation]").count(),0);
    assert.equal(await page.locator("[data-opt=lyricMotion]").isChecked(),true);
    await page.getByText("Advanced settings",{exact:true}).click();
    await page.getByText("Lyrics and motion",{exact:true}).click();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"),page.getByRole("button",{name:"Open LRC"}).click()]);
    await chooser.setFiles({name:"sample.lrc",mimeType:"text/plain",
      buffer:Buffer.from("[00:00]<00:00>Hello <00:02>world\n[00:08]End")});
    await seek(900);
    await page.waitForFunction(() => {
      const root=document.querySelector("#spicy-glow").shadowRoot;
      const words=root.querySelectorAll(".kinetic-word.read");
      return root.querySelector(".source").textContent.includes("Local LRC") && words.length===1 && words[0].textContent.trim()==="Hello";
    });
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
    await page.getByText("Export a clip",{exact:true}).click();
    await visible(".clip-go");
    assert.equal(await page.locator(".clip-format").isVisible(),false);
    await page.getByText("Export options",{exact:true}).click();
    assert.equal(await page.locator(".clip-format").inputValue(),"phone");
    assert.equal(await page.locator(".clip-fps").inputValue(),"30");
    assert.equal(await page.locator(".clip-size").inputValue(),"1080-vertical");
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
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#spicy-glow").count(),0);
    await page.keyboard.press("Control+Alt+KeyL");
    await visible("#spicy-glow");
    assert.equal(await page.locator(".notch").count(),0);
    assert.equal(await page.locator(".seek").isVisible(),false);
    await page.keyboard.press("Control+Alt+KeyL");
    assert.equal(await page.locator("#spicy-glow").count(),0);
    assert.deepEqual(errors,[]);
    console.log("Browser checks passed");
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
