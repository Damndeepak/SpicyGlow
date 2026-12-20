# SpicyGlow

A fullscreen lyrics extension for Spotify Desktop with [Spicetify](https://spicetify.app/). The cover expands into a conversation. Lyrics rise with Kinetic Typography in dark and blue bubbles. A Maps card joins the conversation and folds into a compact card above the next reply. Album artwork drifts gently with playback. The soft neon edge has Normal, Strong and Ultra Strong speeds.

**[Download the extension](https://raw.githubusercontent.com/Damndeepak/SpicyGlow/973f434285d49bfbb54a9958efc8f7e98ef4e174/spicy-glow.js)** · **[Get the offline demo and source](https://github.com/Damndeepak/SpicyGlow/archive/refs/heads/main.zip)** · [MIT license](LICENSE)

Play a song, select the speech bubble in Spotify’s top bar or press **Ctrl + Alt + L**. Press **F** for fullscreen, **S** for settings and **Esc** to exit. SpicyGlow runs independently of other lyrics extensions.

## v1.5.0 motion settings

**Box motion** offers Quick Bubble, Message Slide, Glass Unfold and Soft Pop. **Kinetic Typography** is the only lyric animation. Turn off **Animate lyrics** to show the full active line immediately. **Lyric width** adjusts letter and word spacing from 85–135% (default 110%).

**Neon glow** and **Animate neon** are separate controls. Set the intensity, sweep speed, and one or two colours independently. The Normal sweep uses gradual phase correction rather than periodic jumps. **Cover background blur** is optional and off by default. **Cover depth motion**, **Dim cover**, **Show timeline**, and **Time and date** are independent. Performance **Auto** uses local frame measurements while playing to switch between Full and Light. Light suppresses background blur and decorative map pulses without disabling lyrics.

### Spotify Canvas (experimental, Spotify Desktop)

In Spotify, enable **Settings → Display → Display short, looping visuals on tracks (Canvas)**. Open Spotify’s **Now Playing** side panel and wait for Canvas to appear there, then open SpicyGlow. Keep Spotify’s side panel open behind the overlay. In SpicyGlow, **Cover artwork → Spotify Canvas when available** uses supported looping Canvas media Spotify has already loaded for the track. **Original artwork** turns Canvas off without changing Spotify’s setting. Reduced motion also disables it.

The clip is Spotify’s artist-supplied visual; it may not match the album cover. SpicyGlow falls back to the still when Spotify does not expose a supported clip, including on some client versions or tracks. Nothing is fetched from Apple, no private API or account token is used, and no clip is saved. The release no longer surfaces local clip import. The offline demo does not have a live Spotify Canvas; Windows Spotify playback is not verified.

## Install from Spicetify Marketplace

In Spotify Desktop, open **Marketplace → Extensions**, search for **SpicyGlow**, and choose **Install** once the listing is indexed. If you already installed SpicyGlow manually, disable the manual copy first so the two installs do not compete. Restart Spotify if prompted. This is an early desktop beta; performance differs across devices.

## Windows install

Install [Spotify Desktop and Spicetify](https://spicetify.app/docs/getting-started) first. Finish the first Spicetify setup before continuing. The commands below download the v1.5.0 JavaScript file, verify its SHA-256, back up any existing copy and enable it. Run in a normal PowerShell window. Spotify will restart during `spicetify apply`.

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
        $url = 'https://raw.githubusercontent.com/Damndeepak/SpicyGlow/973f434285d49bfbb54a9958efc8f7e98ef4e174/spicy-glow.js'
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $temp
        $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $temp).Hash
        if ($hash -ne '4eaf86e92f5cd960176f250d2c9015bf29781746df3f82242822c08d96243553') {
            throw 'The download did not match v1.5.0. Nothing installed.'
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

1. Download [spicy-glow.js](https://raw.githubusercontent.com/Damndeepak/SpicyGlow/973f434285d49bfbb54a9958efc8f7e98ef4e174/spicy-glow.js) using **Save as**. Keep the `.js` extension.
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

Move the pointer to reveal the seek bar and top-right controls. Use the side controls to change tracks or volume. Pick **Conversation + Maps** for the mixed thread, **Messages** for bubbles only or **Maps** for a continuous map view. Settings also control the cover intro, dimming, glow, colour, side controls and motion. **Show timeline** toggles song progress and elapsed/total time; **Time and date** toggles the wall clock separately. Playback and keyboard seeking still work with the timeline off. There is no display notch. A positive sync adjustment displays words earlier.

## Lyrics and privacy

- SpicyGlow asks the Spotify client for synced lyrics while the view is open. Availability depends on the track, account and client version. The settings panel reports the timing source. Valid word or syllable timings are used when available. Kinetic Typography animates words between those timings; with line-only timing, word positions are estimated.
- **Open LRC** loads a local timed file for the current track. Enhanced LRC can supply individual word times. The file stays in memory until a track change, reload or exit. Use **Reload lyrics** to return to the online provider.
- **Try LRCLIB if missing** is off by default. Enabling it allows a lookup at [LRCLIB](https://lrclib.net/docs) using title, artist, album and duration when Spotify has no usable synced lyrics or supplies line timing only. It rejects mismatched recording metadata or durations. Native line timing stays unless the matching LRC has better word-level cues. LRCLIB Lyricsfile YAML isn’t parsed in this version. Local tracks skip this lookup.
- The edge light sweeps while Spotify plays; Normal scales to song duration and the stronger speeds run independently. Reduced motion disables the sweep and animated lyric reveal.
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
