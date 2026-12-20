# SpicyGlow optional NopXx artwork helper. Windows PowerShell 5.1 or newer.
# Listens on this PC only. No startup tasks, credentials, or media downloads.
param([switch]$NoListen)
$ErrorActionPreference = 'Stop'

function Get-NopIdentity([string]$Value) {
    return (($Value.Normalize([Text.NormalizationForm]::FormKC).Trim() -replace '\s+', ' ').ToLowerInvariant())
}

function Find-NopArtwork($Results,[string]$Artist,[string]$Album,[bool]$Light) {
    $expectedArtist = Get-NopIdentity $Artist
    $expectedAlbum = Get-NopIdentity $Album
    $sizes = if ($Light) { 486,456,408,360 } else { 768,486,456,408,360 }
    $seen = $false; $selected = ''
    foreach ($row in @($Results) | Select-Object -First 8) {
        if (!$row -or (Get-NopIdentity ([string]$row.artist)) -cne $expectedArtist -or
            (Get-NopIdentity ([string]$row.album)) -cne $expectedAlbum) { continue }
        $url = ''
        foreach ($size in $sizes) {
            if (!$row.animation -or !$row.animation.square) { break }
            $prop = $row.animation.square.PSObject.Properties["${size}p"]
            if (!$prop -or $prop.Value -isnot [string] -or $prop.Value.Length -gt 512) { continue }
            $u = $null
            if ([Uri]::TryCreate($prop.Value,[UriKind]::Absolute,[ref]$u) -and
                $u.Scheme -ceq 'https' -and $u.Host -ceq 'mvod.itunes.apple.com' -and $u.IsDefaultPort -and
                !$u.UserInfo -and !$u.Query -and !$u.Fragment -and
                $u.AbsolutePath -match '^/itunes-assets/HLS(?:Music|Video)\d+/[a-z0-9/._-]+$' -and
                $u.AbsolutePath.EndsWith("_${size}x${size}-.mp4",[StringComparison]::Ordinal)) {
                $url = $u.AbsoluteUri; break
            }
        }
        if ($seen -and $selected -cne $url) { return '' }
        $seen = $true; $selected = $url
    }
    return $selected
}

function Send-NopReply($Stream,[int]$Status,[string]$Origin,[string]$Body,[bool]$Preflight) {
    $reason = @{200='OK';204='No Content';400='Bad Request';403='Forbidden';404='Not Found';405='Method Not Allowed';429='Too Many Requests';502='Bad Gateway'}[$Status]
    $bytes = [Text.Encoding]::UTF8.GetBytes($Body)
    $extra = if ($Origin) { "Vary: Origin`r`nAccess-Control-Allow-Origin: $Origin`r`n" } else { '' }
    if ($Preflight) { $extra += "Access-Control-Allow-Methods: GET`r`nAccess-Control-Allow-Private-Network: true`r`n" }
    $head = [Text.Encoding]::ASCII.GetBytes("HTTP/1.1 $Status $reason`r`nConnection: close`r`nCache-Control: no-store`r`nContent-Type: application/json`r`nX-Content-Type-Options: nosniff`r`nContent-Length: $($bytes.Length)`r`n$extra`r`n")
    $Stream.Write($head,0,$head.Length)
    if ($bytes.Length) { $Stream.Write($bytes,0,$bytes.Length) }
}

function Read-NopRequest($Stream) {
    $buffer = New-Object byte[] 4096
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $n = 0
    while ($n -lt $buffer.Length -and $timer.ElapsedMilliseconds -lt 1800) {
        $b = $Stream.ReadByte()
        if ($b -lt 0) { break }
        $buffer[$n] = $b; $n++
        if ($n -ge 4 -and $buffer[$n-4] -eq 13 -and $buffer[$n-3] -eq 10 -and $buffer[$n-2] -eq 13 -and $buffer[$n-1] -eq 10) {
            $lines = [Text.Encoding]::ASCII.GetString($buffer,0,$n).Split([char]10)
            if ($lines[0].TrimEnd([char]13) -notmatch '^(\w+) ([^\x00-\x20\x7f]+) HTTP/1\.[01]$') { return $null }
            $method = $Matches[1]; $path = $Matches[2]; $headers = @{}
            foreach ($line in @($lines | Select-Object -Skip 1)) {
                if (!$line.Trim()) { continue }
                if ($line.TrimEnd([char]13) -notmatch '^([a-zA-Z0-9-]+):[ \t]*([^\x00-\x1f\x7f]*)$' -or $headers.ContainsKey($Matches[1])) { return $null }
                $headers[$Matches[1]] = $Matches[2].Trim()
            }
            return @{Method=$method; Path=$path; Headers=$headers}
        }
    }
    return $null
}

if ($NoListen) { return }
Add-Type -AssemblyName System.Net.Http
$clientOptions = New-Object Net.Http.HttpClientHandler
$clientOptions.AllowAutoRedirect = $false
$clientOptions.UseCookies = $false
$clientOptions.PreAuthenticate = $false
$http = [Net.Http.HttpClient]::new($clientOptions)
$http.Timeout = [TimeSpan]::FromSeconds(8)
$http.MaxResponseContentBufferSize = 192000
[void]$http.DefaultRequestHeaders.Accept.ParseAdd('application/json')
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,47631)
$origins = @('https://xpui.app.spotify.com','https://open.spotify.com')
$cache = @{}; $nextStart = [DateTime]::MinValue
try {
    $listener.Start(8)
    Write-Host 'SpicyGlow NopXx helper running on 127.0.0.1:47631. Press Ctrl+C to stop.'
    while ($true) {
        if (!$listener.Pending()) { Start-Sleep -Milliseconds 90; continue }
        $socket = $listener.AcceptTcpClient()
        try {
            $socket.ReceiveTimeout = 1500; $socket.SendTimeout = 1500
            $stream = $socket.GetStream()
            $r = Read-NopRequest $stream
            if (!$r) { Send-NopReply $stream 400 '' '' $false; continue }
            $origin = $r.Headers['Origin']
            if ($r.Headers['Host'] -cne '127.0.0.1:47631' -or $origins -cnotcontains $origin) { Send-NopReply $stream 403 '' '' $false; continue }
            if (!$r.Path.StartsWith('/artwork?',[StringComparison]::Ordinal)) { Send-NopReply $stream 404 $origin '' $false; continue }
            if ($r.Method -ceq 'OPTIONS') {
                if ($r.Headers['Access-Control-Request-Method'] -ceq 'GET' -and !$r.Headers['Access-Control-Request-Headers']) {
                    Send-NopReply $stream 204 $origin '' $true
                } else { Send-NopReply $stream 403 $origin '' $false }
                continue
            }
            if ($r.Method -cne 'GET') { Send-NopReply $stream 405 $origin '' $false; continue }
            $query = @{}
            foreach ($part in $r.Path.Substring(9).Split('&')) {
                $pair = $part.Split('=',2)
                if ($pair.Length -ne 2 -or $pair[0] -cnotin @('artist','album','light') -or $query.ContainsKey($pair[0])) { break }
                $query[$pair[0]] = [Net.WebUtility]::UrlDecode($pair[1]).Trim()
            }
            $artist = $query['artist']; $album = $query['album']; $light = $query['light']
            if ($r.Path.Substring(9).Split('&').Length -ne 3 -or $query.Count -ne 3 -or !$artist -or !$album -or
                $artist.Length -gt 180 -or $album.Length -gt 240 -or ($artist+$album) -match '[\x00-\x1f\x7f]' -or $light -cnotmatch '^[01]$') {
                Send-NopReply $stream 400 $origin '' $false; continue
            }
            $key = ConvertTo-Json -Compress -InputObject @((Get-NopIdentity $artist),(Get-NopIdentity $album),$light)
            $now = [DateTime]::UtcNow
            if ($cache.ContainsKey($key) -and $cache[$key].Expires -gt $now) {
                Send-NopReply $stream 200 $origin (ConvertTo-Json -Compress @{url=$cache[$key].Url}) $false; continue
            }
            if ($now -lt $nextStart) { Send-NopReply $stream 429 $origin '' $false; continue }
            $nextStart = $now.AddMilliseconds(1500)
            try {
                $term = [Uri]::EscapeDataString("$artist $album")
                $address = "https://apple-music-artwork.nopxx.site/api/search?term=$term&limit=5&animation=1"
                $text = $http.GetStringAsync($address).GetAwaiter().GetResult()
                $url = Find-NopArtwork (ConvertFrom-Json -InputObject $text).results $artist $album ($light -ceq '1')
                if ($cache.Count -ge 48) { $cache.Clear() }
                $ttl = if ($url) { 30 } else { 5 }
                $cache[$key] = @{ Url=$url; Expires=[DateTime]::UtcNow.AddMinutes($ttl) }
                Send-NopReply $stream 200 $origin (ConvertTo-Json -Compress @{url=$url}) $false
            } catch { Send-NopReply $stream 502 $origin '' $false }
        } catch {
            # A client can disconnect or send a malformed request; keep serving.
        } finally { $socket.Close() }
    }
} finally {
    $listener.Stop()
    $http.Dispose()
}
