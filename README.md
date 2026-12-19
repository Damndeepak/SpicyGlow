# SpicyGlow

A fullscreen lyrics extension for Spotify Desktop with [Spicetify](https://spicetify.app/). The cover expands into a conversation. Words arrive in dark and blue bubbles, then a map card folds away to make room for the reply.

**[Download the extension](https://raw.githubusercontent.com/Damndeepak/SpicyGlow/main/spicy-glow.js)** · **[Get the offline demo and source](https://github.com/Damndeepak/SpicyGlow/archive/refs/heads/main.zip)** · [MIT license](LICENSE)

Play a song, select the speech bubble in Spotify’s top bar or press **Ctrl + Alt + L**. Press **F** for fullscreen, **S** for settings and **Esc** to exit. SpicyGlow runs independently of other lyrics extensions.

## Windows install

Install [Spotify Desktop and Spicetify](https://spicetify.app/docs/getting-started) first. Finish the first Spicetify setup before continuing. The commands below download the v1.0.0 JavaScript file, verify its SHA-256, back up any existing copy and enable it. Run in a normal PowerShell window. Spotify will restart during `spicetify apply`.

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
        $url = 'https://raw.githubusercontent.com/Damndeepak/SpicyGlow/42a06a37d4b6c20bec68c79964594b10075fefc1/spicy-glow.js'
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $temp
        $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $temp).Hash
        if ($hash -ne 'd4e34c418bcef6f11c1dfdb4d44299cea01d06fbb32822a2863e66e88da03559') {
            throw 'The download did not match v1.0.0. Nothing installed.'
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

1. Download [spicy-glow.js](https://raw.githubusercontent.com/Damndeepak/SpicyGlow/main/spicy-glow.js) using **Save as**. Keep the `.js` extension.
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

Move the pointer to reveal the seek bar and top-right controls. Use the side controls to change tracks or volume. Pick **Conversation** for the alternating layout, **Messages** for bubbles only or **Maps** for a continuous map view. Settings also control the cover intro, clock, notch, dimming, glow, colour, side controls and motion. A positive sync adjustment displays words earlier.

## Lyrics and privacy

- SpicyGlow asks the Spotify client for synced lyrics while the view is open. Availability depends on the track, account and client version. The settings panel reports the timing source. With line timing, the animation estimates each word's position within that line.
- **Open LRC** loads a local timed file for the current track. Enhanced LRC can supply individual word times. The file stays in memory until a track change, reload or exit. Use **Reload lyrics** to return to the online provider.
- **Try LRCLIB if missing** is off by default. Enabling it allows a lookup at [LRCLIB](https://lrclib.net/docs) using title, artist, album and duration if Spotify has no synced lyrics. Local tracks skip this lookup.
- The edge light follows beat analysis where available. Otherwise it sweeps with playback time. Reduced motion disables the sweep and individual word effects.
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
node --test tests/timing.test.cjs
npm install --no-save --ignore-scripts playwright-core@1.56.1
node tests/browser.cjs
```

The browser tests use the offline player. For a desktop smoke test, start a track, open the extension, seek backwards, pause, resume, switch tracks and close the overlay. Check a track with no synced lyrics and import a local file.

Contributions are welcome. Include your Spotify version, Spicetify version, operating system and reproduction steps in bug reports. Remove any account details and tokens before posting diagnostics.

SpicyGlow is an independent project. Its license covers the code and original demo assets. Spotify and Spicetify are separate projects.
