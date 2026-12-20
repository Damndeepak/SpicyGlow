const test = require("node:test");
const assert = require("node:assert/strict");
const {phoneClipSettings,phoneClipArgs} = require("../spicy-glow.js");

test("phone MP4 caps 4K size at 1080p and 30 FPS without changing orientation", () => {
  assert.deepEqual(phoneClipSettings("2160-vertical"),{quality:"1080-vertical",fps:30});
  assert.deepEqual(phoneClipSettings("2160-desktop"),{quality:"1080-desktop",fps:30});
  assert.deepEqual(phoneClipSettings("720-vertical"),{quality:"720-vertical",fps:30});
});
test("phone encoder uses H.264, 4:2:0, silent AAC and a progressive MP4 container", () => {
  const args=phoneClipArgs("capture","4.250");
  const value=k=>args[args.indexOf(k)+1];
  assert.equal(value("-c:v"),"libx264");
  assert.equal(value("-vf"),"fps=30,format=yuv420p");
  assert.equal(value("-c:a"),"aac");
  assert.ok(args.includes("anullsrc=r=48000:cl=stereo"));
  assert.equal(value("-movflags"),"+faststart");
  assert.equal(value("-t"),"4.250");
  assert.equal(args.at(-1),"clip.mp4");
});
