# SpicyGlow

A fullscreen lyrics extension for Spotify Desktop with [Spicetify](https://spicetify.app/). The cover expands into a conversation. Lyrics rise with Kinetic Typography in dark and blue bubbles. A Maps card joins the conversation and folds into a compact card above the next reply. Album artwork drifts gently with playback.

**[Download the extension](https://raw.githubusercontent.com/Damndeepak/SpicyGlow/31dbc7613771d958a2635358af7ae5a0be9b4735/spicy-glow.js)** · **[Get the offline demo and source](https://github.com/Damndeepak/SpicyGlow/archive/refs/heads/main.zip)** · [MIT license](LICENSE)

Play a song, select the speech bubble in Spotify’s top bar or press **Ctrl + Alt + L**. Press **F** for fullscreen, **S** for settings and **Esc** to exit. SpicyGlow runs independently of other lyrics extensions.

## v1.5.9 theme and clean edges

In **Settings → Theme**, choose **Silver Mono** for charcoal bubbles, warm-white text and a muted map. **Original** stays the default. Neither theme changes artwork or Canvas colours.

The original still cover fills the player edge to edge without stretching, including when Canvas is unavailable or motion is disabled. A centered crop keeps the source aspect ratio, so a square cover loses some top and bottom on a wide screen. The intentionally inset Small Cover and Album views keep their layouts. There is no horizontal cover fade, vignette, or blurred UI backdrop. Dim cover uses a flat tint. The **V11 Final** edge bloom returns from its original drawing and motion code, without stationary side bands, ambient haze, or Prism effects. It only shows while playing, and is hidden when paused or reduced motion is on. **Normal** uses the original beat-driven push, hold and recoil when beat markers are available; otherwise it drifts with playback rather than claiming beat sync. Strong and Ultra Strong increase travel. The default follows the album colours; custom and two-colour settings are optional, and Silver Mono uses silver. **Cover depth motion**, **Dim cover**, **Show timeline**, and **Time and date** remain independent.

**Box motion** still offers Quick Bubble, Message Slide, Glass Unfold and Soft Pop. **Kinetic Typography**, **Lyric width**, and Spotify Canvas are unchanged. Performance **Auto** switches between Full and Light based on local frame pacing. **Full** draws the moving neon at the display's available cadence with hardware-accelerated WebGL, including 120 Hz on capable hardware. When WebGL acceleration is unavailable, the player automatically uses a lower-rate 2D fallback. **Light** reduces edge render resolution and decorative animation work. No specific frame rate is guaranteed.

### Spotify Canvas (Spotify Desktop)

Turn on Canvas in Spotify's **Settings → Display** and leave Spotify’s **Now Playing** side panel open behind SpicyGlow. In SpicyGlow, choose **Settings → Cover artwork → Spotify Canvas when available**. This setting is on by default; choosing **Original artwork** shows the still. Reduced motion also switches to the still.

SpicyGlow recognizes native Canvas and short silent motion in known Now Playing layouts. It checks for frame-time progress instead of calling the first frame playback. If Spotify stops advancing the animation, the extension may try the exact existing Spotify-hosted public video URL once, if Spotify already exposed it and it has no token or query. Otherwise it restores the still and reports the stall. It does not replay protected media, access private endpoints, or save a copy. Generic long-form videos are ignored.

The browser fixture verified pixel changes while the native frame callback was unavailable, plus recovery after stalling its video. Actual Windows Spotify remains unverified.

### Canvas framing and optional album motion

**Settings → Canvas framing** controls the visible image, not the video source. **Fill Screen** is the default with upper-weighted framing and no extra zoom. It keeps more of the upper part of a portrait clip; it does not detect faces. Existing custom framing is preserved. **Trim Frame** crops farther inward without stretching. Use **Extra zoom**, **Horizontal framing** and **Vertical framing** if a particular video's border is baked in. **Fill Screen** uses a simpler edge-to-edge crop and **Fit Whole** shows the original full frame, including any margins. Existing lyrics and neon are unchanged; no side blur is added.

**M8TEC album art fallback** is optional and off by default. When enabled, SpicyGlow checks [M8TEC’s public API](https://artwork.m8tec.top/) only when Spotify Canvas is unavailable. It sends the artist and album names, not Spotify credentials or history. It accepts only an exact artist/title match and compatible square, clear public video; a fuzzy anniversary/remaster title is rejected. Video streams directly from the public media origin and is not saved. If neither source works, the original still remains. For example, M8TEC returned no animated artwork for the original *Wiped Out!*; its differently titled 10th Anniversary Edition is not substituted.

An actual M8TEC fallback played in the browser demo using *Living Things* by Linkin Park. Spotify Desktop playback of this release has not been tested on Windows.

### Save a cover video on this PC (no helper)

Play a song from the album in Spotify, open **SpicyGlow → Settings → Saved cover video → Add MP4**, and select a video file (up to 16 MB). Up to eight albums can have saved covers. A playable file is saved in Spotify's local app storage and takes priority over online artwork for that album. It is not uploaded, copied to GitHub, or looked up again online. It still plays after closing and reopening the extension, until you remove it or clear local app data. Use **Remove** to return to the online cover sources.

Keep **Cover artwork → Spotify Canvas when available** selected in SpicyGlow to enable moving cover sources, including saved videos. Original artwork mode and Reduce motion still show the static cover. You can leave both online provider toggles off and close the PowerShell helper. A supported local file takes priority only once playback is observed. A missing or invalid clip falls back automatically.

In the browser test a real MP4 played after the page was reopened. Windows Spotify playback was not verified.

### Optional NopXx animated artwork support

[**NopXx**](https://github.com/NopXx/apple-music-artwork-search) is off by default. When enabled, it is tried after Spotify Canvas and before M8TEC (if enabled), with still artwork as the last fallback. It cannot supply an animation that Apple does not have for that exact album. The exact Post Malone album *beerbongs & bentleys* returned a 768p H.264 animation during testing; app playback on Windows Spotify has not been verified.

NopXx's hosted lookup does not allow cross-origin browser reads. The optional helper uses Windows PowerShell 5.1 or later, no Node.js or admin access. It listens on **127.0.0.1:47631** only, accepts artwork lookup from Spotify player origins, and forwards only artist and album names as a search to NopXx, never Spotify tokens or cookies. It returns compatible public Apple video URLs, does not proxy videos, and stores only a limited in-memory cache. It never starts on boot.

1. Update SpicyGlow using the Windows install below.
2. In a separate normal PowerShell window run the following checked download and start command. Leave the window open while using NopXx. **Ctrl+C** stops it. If Windows policy blocks the script, do not bypass it; Canvas and M8TEC still work normally.
3. In SpicyGlow **Settings → NopXx album art fallback**, turn it on. If Spotify requests permission to access this local helper, allow it only for Spotify if you want the feature. If the helper is closed, the extension still shows any other available source.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $dir = Join-Path $env:LOCALAPPDATA 'SpicyGlow'
    $null = New-Item -ItemType Directory -Path $dir -Force
    $target = Join-Path $dir 'nopxx-helper.ps1'
    $temp = [System.IO.Path]::GetTempFileName()
    try {
        $url = 'https://raw.githubusercontent.com/Damndeepak/SpicyGlow/3e0b8de246a3bf7c052da3968fee4b78e0eee9e6/nopxx-helper.ps1'
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $temp
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $temp).Hash -ne 'b5942797fef5c1457733f92c596857293a77621838c4a997576195fa6a4f7dcc') {
            throw 'NopXx helper checksum mismatch. Nothing was run.'
        }
        Copy-Item -LiteralPath $temp -Destination $target -Force
    } finally {
        Remove-Item -LiteralPath $temp -ErrorAction SilentlyContinue
    }
    & $target
}
```

To start the already verified helper again next session: `& "$env:LOCALAPPDATA\SpicyGlow\nopxx-helper.ps1"`.

## Install from Spicetify Marketplace

In Spotify Desktop, open **Marketplace → Extensions**, search for **SpicyGlow**, and choose **Install** once the listing is indexed. If you already installed SpicyGlow manually, disable the manual copy first so the two installs do not compete. Restart Spotify if prompted. This is an early desktop beta; performance differs across devices.

## Windows install

Install [Spotify Desktop and Spicetify](https://spicetify.app/docs/getting-started) first. Finish the first Spicetify setup before continuing. The commands below download the v1.5.9 JavaScript file, verify its SHA-256, back up any existing copy and enable it. Run in a normal PowerShell window. Spotify will restart during `spicetify apply`.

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
        $url = 'https://raw.githubusercontent.com/Damndeepak/SpicyGlow/31dbc7613771d958a2635358af7ae5a0be9b4735/spicy-glow.js'
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $temp
        $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $temp).Hash
        if ($hash -ne '8097200754548f3987f195400c4f9158165570f10733fc9156761b65d87a2ebd') {
            throw 'The download did not match v1.5.9. Nothing installed.'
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

1. Download [spicy-glow.js](https://raw.githubusercontent.com/Damndeepak/SpicyGlow/31dbc7613771d958a2635358af7ae5a0be9b4735/spicy-glow.js) using **Save as**. Keep the `.js` extension.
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

- SpicyGlow asks the Spotify client for synced lyrics while the view is open. Availability depends on the track, account and client version. The settings panel reports the timing source. Valid word or syllable timings are used when available. Kinetic Typography animates words between those timings; with line-only timing, word positions are estimated.
- **Open LRC** loads a local timed file for the current track. Enhanced LRC can supply individual word times. The file stays in memory until a track change, reload or exit. Use **Reload lyrics** to return to the online provider.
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
