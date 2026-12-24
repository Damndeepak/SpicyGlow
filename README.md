# SpicyGlow

A fullscreen lyrics extension for Spotify Desktop with [Spicetify](https://spicetify.app/). The cover expands into a conversation. Lyrics rise with Kinetic Typography in dark and blue bubbles. A Maps card joins the conversation and folds into a compact card above the next reply. Album artwork drifts gently with playback.

**[Download the extension](https://raw.githubusercontent.com/Damndeepak/SpicyGlow/bbed6aa5dece719ad61ebfd59ad576ad9a86f35e/spicy-glow.js)** · **[Get the offline demo and source](https://github.com/Damndeepak/SpicyGlow/archive/refs/heads/main.zip)** · [MIT license](LICENSE)

Play a song, select the speech bubble in Spotify’s top bar or press **Ctrl + Alt + L**. Press **F** for fullscreen, **S** for settings and **Esc** to exit. SpicyGlow runs independently of other lyrics extensions.

## Try one song and tell me what you'd change

Play one track in SpicyGlow, then [share what worked and what you'd change](https://github.com/Damndeepak/SpicyGlow/issues/28). Feedback on lyric timing, readability, cover-art motion, and performance on lower-end PCs is especially useful. If you build Spicetify extensions, a quick code review or UI suggestion is welcome too.

If you’d use it again, consider clicking **Star** on [GitHub](https://github.com/Damndeepak/SpicyGlow). No star needed to leave feedback.

## Settings

Quick settings contains Theme, Lyrics, Neon glow and Show timeline. Open **Export a clip** for the time range and size; frame rate, format and save folder are inside **Export options**. **Advanced settings** groups artwork, neon, lyric timing and performance controls. Existing preferences are preserved.

## Theme and clean edges

In **Settings → Theme**, choose **Silver Mono** for charcoal bubbles, warm-white text and a muted map. **Original** stays the default. Neither theme changes artwork or Canvas colours.

The original still cover fills the player edge to edge without stretching, including when Canvas is unavailable or motion is disabled. A centered crop keeps the source aspect ratio, so a square cover loses some top and bottom on a wide screen. The intentionally inset Small Cover and Album views keep their layouts. There is no horizontal cover fade, vignette, or blurred UI backdrop. Dim cover uses a flat tint. The **V11 Final** edge bloom returns from its original drawing and motion code, without stationary side bands, ambient haze, or Prism effects. It only shows while playing, and is hidden when paused or reduced motion is on. **Normal** uses the original beat-driven push, hold and recoil when beat markers are available; otherwise it drifts with playback rather than claiming beat sync. Strong and Ultra Strong increase travel. The default follows the album colours; custom and two-colour settings are optional, and Silver Mono uses silver. **Cover depth motion**, **Dim cover**, **Show timeline**, and **Time and date** remain independent.

**Box motion** offers Quick Bubble, Message Slide, Glass Unfold and Soft Pop. Quick Bubble now gives message bubbles a soft lift and Maps a separate expanding entrance. The active lyric words lift slightly above the baseline and then settle. Settings uses a lightweight tinted glass finish without a live background blur. **Kinetic Typography**, **Lyric width**, and Spotify Canvas are unchanged. Performance **Auto** switches between Full and Light based on local frame pacing. **Full** draws the moving neon at the display's available cadence with hardware-accelerated WebGL, including 120 Hz on capable hardware. When WebGL acceleration is unavailable, the player automatically uses a lower-rate 2D fallback. **Light** reduces edge render resolution and decorative animation work. No specific frame rate is guaranteed.

### Spotify Canvas (Spotify Desktop)

Turn on Canvas in Spotify's **Settings → Display** and leave Spotify’s **Now Playing** side panel open behind SpicyGlow. In SpicyGlow, choose **Settings → Advanced settings → Cover artwork → Animated artwork (auto)**. This setting is on by default; choosing **Original artwork** shows the still. Reduced motion also switches to the still.

SpicyGlow recognizes native Canvas and short silent motion in known Now Playing layouts. It checks for frame-time progress instead of calling the first frame playback. If Spotify stops advancing the animation, the extension may try the exact existing Spotify-hosted public video URL once, if Spotify already exposed it and it has no token or query. Otherwise it restores the still and reports the stall. It does not replay protected media, access private endpoints, or save a copy. Generic long-form videos are ignored.

The browser fixture verified pixel changes while the native frame callback was unavailable, plus recovery after stalling its video. Actual Windows Spotify remains unverified.

### Canvas framing and optional album motion

**Settings → Advanced settings → Cover artwork → Canvas framing** controls the visible image, not the video source. **Keep Top · crop bottom** is the new default. It fits the source width without stretching, starts at the exact top, and clips only the overflow at the bottom. This disables framing drift and zoom. Video that needs more space below can use **Full Video + Colour Fill** instead. This is not face detection and cannot recover parts missing from the source. Existing custom framing is preserved. **Trim Frame** crops farther inward without stretching. Use **Extra zoom**, **Horizontal framing** and **Vertical framing** if a particular video's border is baked in. **Fill Screen** uses a simpler edge-to-edge crop and **Fit Whole** shows the original full frame, including any margins. Existing lyrics and neon are unchanged; no side blur is added.

**Settings → Cover art → Drifting cover colours** adds an optional moving mesh using the existing cover palette. It pauses with playback. A saved local cover has priority.

**Try Apple Music before Spotify** is off on new installs. Existing saved choices are kept. Enable it under **Settings → Cover art → Cover videos & privacy** to allow Apple/M8TEC lookups. SpicyGlow checks the exact album in the system locale's public iTunes storefront, then the US if needed, and uses [M8TEC's public resolver](https://artwork.m8tec.top/) to locate the publicly playable Apple Music motion file. The artwork video loads directly from Apple. No NopXx process, script window, Node.js, manual download, or Spicy Lyrics backend is involved. The public lookup sees artist and album names or the matching public album link, not Spotify credentials or play history.

An available Apple Music cover takes priority after playback is observed. Spotify Canvas can play while the lookup runs or if there is no compatible exact match; the static cover remains a final fallback. Different editions are not substituted. Not every album or Spotify Desktop codec build will support motion. The Windows Spotify client has not been tested for this release.

### Full Video + Colour Fill

Choose **Settings → Advanced settings → Cover artwork → Canvas framing → Full Video + Colour Fill** to show the whole animation without crop, stretch, blur or added zoom. The remaining space uses the album palette, not a blurred duplicate. This applies to Spotify Canvas, Apple Music motion, and saved cover videos. This mode does not replace the source stream, change its resolution, or sharpen it artificially. **Fit Whole** remains available with a neutral background.

### Clip Export (experimental)

**Phone MP4** is now the default for mobile sharing. It saves progressive H.264 MP4 with 4:2:0 video and silent AAC, up to 1080p at 60 FPS. The first use downloads the same pinned codec runtime used by artwork compatibility (~32 MB); clip encoding runs locally, with no upload or helper. Keep Spotify open while it finishes. Longer clips can take a few minutes. Phone 45 and 60 FPS record only fresh window frames and checks for stalls and repeated output frames. If it cannot keep up, it reports the issue instead of auto-saving a choppy file. 45 FPS is the default. Try 720p / 45 FPS for a lighter capture, or select 30 or 60 FPS explicitly in **Export options**. **Original recording (Auto)** is still available for 4K or a WebM master. For an unchanged copy, use file transfer or WhatsApp’s **Document** attachment, not its normal video picker. Instagram may re-encode uploaded video; keeping 60 FPS after publishing is not guaranteed.

1. In **SpicyGlow → Settings → Export a clip**, choose **Allow window capture**, then share only the Spotify window or app tab. The browser or player prompts for each new sharing session, but not for each clip while that stream remains connected.
2. After the initial picker closes, press **F** and reopen **Settings → Export a clip**. Select start/end and size. Frame rate and format are under **Export options**. **Capture Clip** uses the existing connection, so it does not reopen the share picker.
3. The exported clip downloads automatically to the normal download destination, usually Downloads. If it is missing, select **Save clip**; the picker opens at Downloads when your client supports it. For verified automatic saves, use **Set up Downloads (once)** and select your Downloads folder. Selecting it after capture also saves the current preview. The Saved popup appears only after a direct write is verified.
4. **Disconnect**, the system's **Stop sharing**, or closing SpicyGlow ends the connection. Permission is not persisted overnight or after restarting Spotify. No audio is recorded and nothing is uploaded.

Exports show the cover artwork and lyrics without the edge neon or clock. Normal playback retains your previous settings. Once capture completes, **Export preview** plays the same encoded local file used for download, not the uncompressed live rendering. The source crop and output resolution are shown below Clip Export. A small inner crop avoids sampling the edge outside the lyrics view. Higher target bitrates and detail-first capture help preserve text and cover edges, but the card does not invent detail when a low-resolution source is enlarged.

Portrait mode reflows the existing SpicyGlow lyrics and artwork into a 9:16 region; laptop mode retains the wide view. 720p/1080p/4K output sizes and targets of 30, 45, or 60 FPS are available. 4K output cannot add detail to lower-resolution capture and is limited to 20 seconds; other presets allow 45 seconds. The actual rate and format depend on the encoder and performance. The designed capture interval is validated against the song playhead, and obviously throttled captures fail rather than being offered as smooth. The feature requires an allowed Chromium screen-sharing picker (the app is verified with an in-frame marker), MediaRecorder, and a supported encoder. A simulated picker test reused one sharing grant across two captures and produced an automatic local portrait download; sustained 60 FPS and native Windows Spotify capture have **not** been verified. If the app declines window sharing, there is no automatic export in that build.

### Save a cover video on this PC (no helper)

Play a song from the album in Spotify, open **SpicyGlow → Settings → Advanced settings → Cover artwork → Saved cover video → Add MP4**, and select a video file (up to 16 MB). Up to eight albums can have saved covers. A playable file is saved in Spotify's local app storage and takes priority over online artwork for that album. It is not uploaded, copied to GitHub, or looked up again online. It still plays after closing and reopening the extension, until you remove it or clear local app data. Use **Remove** to return to the online cover sources.

Keep **Cover artwork → Animated artwork (auto)** selected in SpicyGlow to enable moving cover sources, including saved videos. Original artwork mode and Reduce motion still show the static cover. You can leave both online provider toggles off and close the PowerShell helper. A supported local file takes priority only once playback is observed. A missing or invalid clip falls back automatically.

In the browser test a real MP4 played after the page was reopened. Windows Spotify playback was not verified.

### WebM compatibility fallback

If the player rejects a matched Apple MP4 or it does not advance, SpicyGlow can convert it locally to a silent 360 px / 12 FPS WebM (up to 24 seconds). The first conversion needs an approximately 32 MB download of the checksum-verified [single-threaded FFmpeg.wasm core](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10) from jsDelivr. No album or video is uploaded to the CDN. One background worker runs at a time, stops on album changes, and keeps up to three results in memory for the session. Lyrics and any Spotify Canvas stay available while it prepares. No additional PowerShell window, local service, or account is required. If the player's security policy blocks the worker or the Apple source is unavailable, it keeps other artwork.

Tested in Chromium with native MP4 support deliberately reported as unavailable: Post Malone's public Apple clip was converted and the WebM advanced behind the lyrics. Actual Windows Spotify compatibility is not yet verified.

The older NopXx helper is no longer used by this release. Close its window if one is still running.

## Install from Spicetify Marketplace

In Spotify Desktop, open **Marketplace → Extensions**, search for **SpicyGlow**, and choose **Install** once the listing is indexed. If you already installed SpicyGlow manually, disable the manual copy first so the two installs do not compete. Restart Spotify if prompted. This is an early desktop beta; performance differs across devices.

## Windows install

Install [Spotify Desktop and Spicetify](https://spicetify.app/docs/getting-started) first. Finish the first Spicetify setup before continuing. The commands below download the v1.5.23 JavaScript file, verify its SHA-256, back up any existing copy and enable it. Run in a normal PowerShell window. Spotify will restart during `spicetify apply`.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $null = Get-Command spicetify -ErrorAction Stop
    $config = (spicetify -c | Select-Object -Last 1).Trim()
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $config -PathType Leaf)) {
        throw 'Complete Spicetify setup first.'
    }
    $dir = Join-Path (Split-Path -Parent $config) 'Extensions'
    $null = New-Item -ItemType Directory -Path $dir -Force
    $target = Join-Path $dir 'spicy-glow.js'
    $temp = [System.IO.Path]::GetTempFileName()
    try {
        $url = 'https://raw.githubusercontent.com/Damndeepak/SpicyGlow/bbed6aa5dece719ad61ebfd59ad576ad9a86f35e/spicy-glow.js'
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $temp
        $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $temp).Hash
        if ($hash -ne 'd7d3e2b3188a8e397b446bdeee3c9515e91c968a295b7070c7eea30938593697') {
            throw 'The download did not match v1.5.23. Nothing installed.'
        }
        if (Test-Path -LiteralPath $target) {
            Copy-Item -LiteralPath $target -Destination "$target.$(Get-Date -Format yyyyMMddHHmmss).bak"
        }
        Copy-Item -LiteralPath $temp -Destination $target -Force
    } finally {
        Remove-Item -LiteralPath $temp -ErrorAction SilentlyContinue
    }
    spicetify config extensions spicy-glow.js
    if ($LASTEXITCODE -ne 0) { throw 'Spicetify could not enable the extension.' }
    spicetify apply
    if ($LASTEXITCODE -ne 0) { throw 'Apply failed. Check your Spicetify setup.' }
}
```

### Manual install on Windows, macOS or Linux

1. Download [spicy-glow.js](https://raw.githubusercontent.com/Damndeepak/SpicyGlow/bbed6aa5dece719ad61ebfd59ad576ad9a86f35e/spicy-glow.js) using **Save as**. Keep the `.js` extension.
2. Run `spicetify -c` to locate your configuration file. Place the download in the `Extensions` folder next to that file.
3. Run the two commands below.

```sh
spicetify config extensions spicy-glow.js
spicetify apply
```

### Disable

```sh
spicetify config extensions spicy-glow.js-
spicetify apply
```

The local file stays in your Extensions folder. See the [Spicetify configuration reference](https://spicetify.app/docs/customization/config-file) for more details.

## Controls

| Action | Shortcut |
| --- | --- |
| Open or close SpicyGlow | Ctrl + Alt + L |
| Switch between cover and lyrics | L |
| Show settings | S |
| Toggle fullscreen where supported | F |
| Play or pause | Space |
| Seek five seconds | Left / Right |
| Dismiss settings or close the player | Esc |

Move the pointer to reveal the seek bar and top-right controls. Use the side controls to change tracks or volume. Pick **Conversation + Maps** for the mixed thread, **Messages** for bubbles only or **Maps** for a continuous map view. Settings also control the theme, cover intro, dimming, side controls and motion. **Show timeline** toggles song progress and elapsed/total time; **Time and date** toggles the wall clock separately. Playback and keyboard seeking still work with the timeline off. There is no display notch. A positive sync adjustment displays words earlier.

## Lyrics and privacy

- Unless **Use local lyrics only** is selected, SpicyGlow asks the Spotify client for synced lyrics while the view is open. Availability depends on the track, account and client version. The settings panel reports the timing source. Valid word or syllable timings are used when available. Kinetic Typography animates words between those timings; with line-only timing, word positions are estimated.
- **Lyrics & timing → Find or import lyrics → Open lyrics file** accepts local LRC, enhanced LRC, timed text and TTML up to 500 KB. TTML supports timed paragraphs and spans with clock or offset times. Frame clocks, complex nested timelines and style sheets are unsupported.
- **Highlight synced words** follows supplied word or syllable cues and shows TTML backing vocals marked with `x-bg`. **Save for this song** stores timing and width locally.
- Up to six recent songs with synced lyrics are cached in memory until the player closes. **Reload lyrics** refreshes the current song when online lookup is enabled. No upcoming songs are fetched.
- **Try LRCLIB if missing** is off by default. Enabling it allows a lookup at [LRCLIB](https://lrclib.net/docs) using title, artist, album and duration when Spotify has no usable synced lyrics or supplies line timing only. It rejects mismatched recording metadata or durations. Native line timing stays unless the matching LRC has better word-level cues. LRCLIB Lyricsfile YAML isn’t parsed in this version. Local tracks skip this lookup.
- Reduced motion disables animated lyric reveal, cover motion, and Canvas playback within SpicyGlow.
- The map is an original illustration with a fixed Central Park label. The extension does not request location, microphone access or credentials. It stores display preferences locally.

An example of word timing in a local file follows.

```text
[00:00.00]<00:00.00>Did <00:00.42>you <00:00.80>see <00:01.15>the <00:01.42>sky?
[00:02.10]<00:02.10>It <00:02.40>turned <00:02.95>blue
```

## Preview and development

Extract the source ZIP and open [demo/index.html](demo/index.html) in a modern desktop browser. The offline demo drives the same extension with a simulated player, original artwork and sample lines. It has no audio. Only [spicy-glow.js](spicy-glow.js) is needed inside Spotify.

Run the timing tests with Node.js 20 or newer. Chrome and Playwright Core are optional for the browser checks. Set `CHROME_PATH` if Chrome is installed in a custom location.

```sh
node --check spicy-glow.js
node --test tests/*.test.cjs
npm install --no-save --ignore-scripts playwright-core@1.56.1
node tests/browser.cjs
```

The browser tests use the offline player. For a desktop smoke test, start a track, open the extension, seek backwards, pause, resume, switch tracks and close the overlay. Check a track with no synced lyrics and import a local file.

Contributions are welcome. Include your Spotify version, Spicetify version, operating system and reproduction steps in bug reports. Remove any account details and tokens before posting diagnostics.

SpicyGlow is an independent project. Its license covers the code and original demo assets. Spotify and Spicetify are separate projects.
