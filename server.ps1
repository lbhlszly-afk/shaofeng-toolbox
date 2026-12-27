# 邵峰练字全能教师工具箱 - 本地零依赖后台服务 (支持无黑框运行与心跳自动退出)
param(
  [int]$StartPort = 18820,
  [string]$PortFile = '',
  [int]$IdleTimeoutSec = 30
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls11 -bor [Net.SecurityProtocolType]::Tls } catch {}

$AppDir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $AppDir
$PrefsPath = Join-Path $AppDir 'user_prefs.json'
$VersionPath = Join-Path $AppDir 'version.txt'
$UpdateConfigPath = Join-Path $AppDir 'update_config.json'
$BackupDir = Join-Path $AppDir '_backup'
$TempDir = Join-Path $env:TEMP 'ShaofengMediaBox'
$ActivePortFile = Join-Path $env:TEMP 'ShaofengApp_ActivePort.txt'
if (-not (Test-Path $TempDir)) { New-Item -ItemType Directory -Path $TempDir -Force | Out-Null }

function Get-CurrentVersion {
  if (Test-Path $VersionPath) {
    $v = ([System.IO.File]::ReadAllText($VersionPath, [System.Text.Encoding]::UTF8)).Trim()
    if ($v) { return $v }
  }
  return '3.5'
}

function Compare-SemVer([string]$remoteVer, [string]$localVer) {
  $rParts = ($remoteVer -replace '[^0-9.]', '').Split('.') | Where-Object { $_ -ne '' } | ForEach-Object { [int]$_ }
  $lParts = ($localVer -replace '[^0-9.]', '').Split('.') | Where-Object { $_ -ne '' } | ForEach-Object { [int]$_ }
  $maxLen = [Math]::Max($rParts.Count, $lParts.Count)
  for ($i = 0; $i -lt $maxLen; $i++) {
    $rv = if ($i -lt $rParts.Count) { $rParts[$i] } else { 0 }
    $lv = if ($i -lt $lParts.Count) { $lParts[$i] } else { 0 }
    if ($rv -gt $lv) { return 1 }
    if ($rv -lt $lv) { return -1 }
  }
  return 0
}

function Get-UpdateConfig {
  $cfg = @{ githubRepo = ''; branch = 'main'; customManifestUrl = '' }
  if (Test-Path $UpdateConfigPath) {
    try {
      $raw = [System.IO.File]::ReadAllText($UpdateConfigPath, [System.Text.Encoding]::UTF8)
      $parsed = $raw | ConvertFrom-Json
      if ($parsed.githubRepo) { $cfg.githubRepo = ([string]$parsed.githubRepo).Trim() }
      if ($parsed.branch) { $cfg.branch = ([string]$parsed.branch).Trim() }
      if ($parsed.customManifestUrl) { $cfg.customManifestUrl = ([string]$parsed.customManifestUrl).Trim() }
    } catch {}
  }
  return $cfg
}

function Get-UpdateMirrors($cfg) {
  $mirrors = @()
  if ($cfg.customManifestUrl) {
    $u = $cfg.customManifestUrl.Trim()
    $baseUrl = $u.Substring(0, $u.LastIndexOf('/') + 1)
    $mirrors += @{ name = '自定义更新源'; manifestUrl = $u; baseUrl = $baseUrl }
  }
  if ($cfg.githubRepo -and ($cfg.githubRepo -match '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$')) {
    $repo = $cfg.githubRepo.Trim()
    $br = if ($cfg.branch) { $cfg.branch.Trim() } else { 'main' }
    $mirrors += @{
      name = 'jsDelivr 高速线路'
      manifestUrl = "https://cdn.jsdelivr.net/gh/$repo@$br/manifest.json"
      baseUrl = "https://cdn.jsdelivr.net/gh/$repo@$br/"
    }
    $mirrors += @{
      name = '国内镜像加速线路'
      manifestUrl = "https://ghfast.top/https://raw.githubusercontent.com/$repo/$br/manifest.json"
      baseUrl = "https://ghfast.top/https://raw.githubusercontent.com/$repo/$br/"
    }
    $mirrors += @{
      name = 'GitHub 官方直连'
      manifestUrl = "https://raw.githubusercontent.com/$repo/$br/manifest.json"
      baseUrl = "https://raw.githubusercontent.com/$repo/$br/"
    }
  }
  return $mirrors
}

function Download-Bytes([string]$url, [int]$timeoutMs = 10000) {
  $req = [System.Net.HttpWebRequest]::Create($url)
  $req.Timeout = $timeoutMs
  $req.ReadWriteTimeout = $timeoutMs
  $req.UserAgent = 'ShaofengToolboxUpdater/3.5'
  $req.CachePolicy = New-Object System.Net.Cache.HttpRequestCachePolicy([System.Net.Cache.HttpRequestCacheLevel]::NoCacheNoStore)
  $resp = $req.GetResponse()
  try {
    $ms = New-Object System.IO.MemoryStream
    $resp.GetResponseStream().CopyTo($ms)
    return $ms.ToArray()
  } finally {
    $resp.Close()
  }
}

function Get-Sha256Hex([byte[]]$bytes) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha.ComputeHash($bytes)
    return ([BitConverter]::ToString($hash) -replace '-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

function Fetch-RemoteManifest($cfg) {
  $mirrors = Get-UpdateMirrors $cfg
  if ($mirrors.Count -eq 0) {
    return @{ ok = $false; configured = $false; error = '尚未绑定远程更新仓库地址' }
  }
  $lastErr = ''
  $ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  foreach ($m in $mirrors) {
    try {
      $sep = if ($m.manifestUrl.Contains('?')) { '&' } else { '?' }
      $bytes = Download-Bytes ($m.manifestUrl + "${sep}t=$ts") 8000
      $text = [System.Text.Encoding]::UTF8.GetString($bytes).TrimStart([char]0xFEFF)
      $manifest = $text | ConvertFrom-Json
      if (-not $manifest.version) { throw 'manifest 缺少 version 字段' }
      return @{ ok = $true; configured = $true; mirror = $m; manifest = $manifest }
    } catch {
      $lastErr = "$($m.name): $($_.Exception.Message)"
    }
  }
  return @{ ok = $false; configured = $true; error = "所有更新线路均连接失败（$lastErr）" }
}

# 探查当前电脑已安装的中文字体列表（启动后按需缓存一次，极速响应）
$script:CachedFontsJson = $null
function Get-InstalledChineseFontsJson {
  if ($script:CachedFontsJson) { return $script:CachedFontsJson }
  try {
    Add-Type -AssemblyName System.Drawing
    $ifc = New-Object System.Drawing.Text.InstalledFontCollection
    $priorityNames = @(
      '宋体','方正小标宋简体','华文中宋','仿宋','华文宋体','新宋体',
      '华康金文体 Std W3','隶书','华文隶书','汉仪赤云隶 W','金桥繁隶书','叶根友古刻体','茶碗古刻繁体',
      '楷体','华文楷体','方正楷体简体','方正苏新诗柳楷简体','字酷堂清楷体','字酷堂海藏楷体','Aa楷体','叶根友唐楷简',
      '华文行楷','罗西钢笔行楷','Aa马上行楷','仓耳天群行楷 W01','方正瘦金书简体','方正榜书行简体','华文新魏','方正舒体',
      '书体坊兰亭体','李旭科书法 v1.4','中山行书百年纪念版','禹卫书法行书简体...','黑体','微软雅黑'
    )
    $list = New-Object System.Collections.ArrayList
    $seen = @{}
    foreach ($fam in $ifc.Families) {
      $zh = $fam.GetName(2052)
      $en = $fam.GetName(1033)
      if (-not $zh) { $zh = $en }
      if (-not $en) { $en = $zh }
      $isCjk = ($zh -match '[\u4e00-\u9fa5]') -or ($en -match '(SimSun|NSimSun|KaiTi|FangSong|SimHei|LiSu|YouYuan|STSong|STKaiti|STFangsong|STXingkai|STLiti|STXinwei|STZhongsong|YaHei|FZ|JinWen|Source Han|Noto Sans SC|Noto Serif SC|LXGW)')
      if (-not $isCjk) { continue }
      if ($seen.ContainsKey($zh)) { continue }
      $seen[$zh] = $true

      $rank = 999
      $pIdx = [Array]::IndexOf($priorityNames, $zh)
      if ($pIdx -ge 0) { $rank = $pIdx }
      elseif ($zh -match '(宋|仿宋)') { $rank = 100 }
      elseif ($zh -match '(篆|金文|隶|古刻|印)') { $rank = 120 }
      elseif ($zh -match '(楷|行|书|魏|舒|兰亭)') { $rank = 150 }
      else { $rank = 300 }

      $css = if ($en -ne $zh) { "'$en', '$zh', serif" } else { "'$zh', serif" }
      [void]$list.Add([PSCustomObject]@{
        zh = $zh
        en = $en
        css = $css
        rank = $rank
      })
    }
    $sorted = $list | Sort-Object rank, zh | ForEach-Object { @{ zh = $_.zh; en = $_.en; css = $_.css } }
    $script:CachedFontsJson = (@{ ok = $true; count = @($sorted).Count; fonts = @($sorted) } | ConvertTo-Json -Depth 5 -Compress)
  } catch {
    $script:CachedFontsJson = '{"ok":true,"count":0,"fonts":[]}'
  }
  return $script:CachedFontsJson
}

function Find-FFmpeg {
  foreach ($c in @((Join-Path $RootDir 'bin\ffmpeg.exe'), (Join-Path $RootDir 'ffmpeg.exe'))) {
    if (Test-Path $c) { return $c }
  }
  $cmd = Get-Command 'ffmpeg' -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

function Get-MediaInfo([string]$ffmpegPath, [string]$filePath) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $ffmpegPath
  $psi.Arguments = "-hide_banner -i `"$filePath`""
  $psi.RedirectStandardError = $true; $psi.RedirectStandardOutput = $true
  $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  $p = [System.Diagnostics.Process]::Start($psi)
  $err = $p.StandardError.ReadToEnd()
  $p.WaitForExit()
  $dur = 0.0
  if ($err -match 'Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)') {
    $dur = ([double]$matches[1]) * 3600 + ([double]$matches[2]) * 60 + ([double]$matches[3])
  }
  return @{ duration = $dur; hasAudio = ($err -match 'Stream #\d+:\d+.*Audio:'); hasVideo = ($err -match 'Stream #\d+:\d+.*Video:') }
}

function Run-FFmpeg([string]$ffmpegPath, [string]$argsStr) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $ffmpegPath
  $psi.Arguments = $argsStr
  $psi.RedirectStandardError = $true; $psi.RedirectStandardOutput = $true
  $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  $p = [System.Diagnostics.Process]::Start($psi)
  $stderr = $p.StandardError.ReadToEnd()
  $p.WaitForExit()
  return @{ exitCode = $p.ExitCode; stderr = $stderr }
}

function Send-Json($res, $obj, [int]$status = 200) {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Depth 6 -Compress))
  $res.StatusCode = $status; $res.ContentType = 'application/json; charset=utf-8'
  $res.AddHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length); $res.OutputStream.Close()
}

function Send-FileText($res, [string]$filePath, [string]$ct) {
  $bytes = [System.IO.File]::ReadAllBytes($filePath)
  $res.StatusCode = 200; $res.ContentType = $ct
  $res.AddHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length); $res.OutputStream.Close()
}

function Sanitize-Ext([string]$ext) {
  if (-not $ext) { return 'bin' }
  $clean = ($ext -replace '[^a-zA-Z0-9]', '').ToLower()
  if ($clean.Length -eq 0 -or $clean.Length -gt 8) { return 'bin' }
  return $clean
}

function Safe-Time([string]$t) {
  if (-not $t) { return '' }
  $tr = $t.Trim()
  if ($tr -match '^(\d{1,2}:)?\d{1,2}:\d{1,2}(\.\d+)?$' -or $tr -match '^\d+(\.\d+)?$') { return $tr }
  return ''
}

function Build-AtempoFilter([double]$speed) {
  $fs = @(); $s = $speed
  while ($s -gt 2.0) { $fs += 'atempo=2.0'; $s = $s / 2.0 }
  while ($s -lt 0.5) { $fs += 'atempo=0.5'; $s = $s / 0.5 }
  $fs += ('atempo={0:F3}' -f $s)
  return ($fs -join ',')
}

# 绑定可用本地端口
$listener = $null; $port = $StartPort
for ($i = 0; $i -lt 30; $i++) {
  $tp = $StartPort + $i
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://127.0.0.1:$tp/")
  try { $l.Start(); $listener = $l; $port = $tp; break } catch { $l.Close() }
}
if (-not $listener) { exit 1 }

if ($PortFile) {
  [System.IO.File]::WriteAllText($PortFile, "$port", [System.Text.Encoding]::ASCII)
}
try { [System.IO.File]::WriteAllText($ActivePortFile, "$port", [System.Text.Encoding]::ASCII) } catch {}

$fileRegistry = @{}
$running = $true
$everConnected = $false
$lastActivity = [DateTime]::UtcNow

try {
  $pendingTask = $listener.GetContextAsync()
  while ($running -and $listener.IsListening) {
    if (-not $pendingTask.Wait(1000)) {
      # 心跳超时自动清理退出（仅在 App 窗口已连接过、关闭后超过 IdleTimeoutSec 无请求时退出）
      if ($IdleTimeoutSec -gt 0 -and $everConnected) {
        if (([DateTime]::UtcNow - $lastActivity).TotalSeconds -ge $IdleTimeoutSec) {
          break
        }
      }
      continue
    }

    $ctx = $pendingTask.Result
    $pendingTask = $listener.GetContextAsync()
    $req = $ctx.Request; $res = $ctx.Response
    $path = $req.Url.AbsolutePath; $method = $req.HttpMethod
    $lastActivity = [DateTime]::UtcNow

    try {
      if ($method -eq 'GET' -and ($path -eq '/' -or $path -eq '/index.html')) {
        $everConnected = $true
        Send-FileText $res (Join-Path $AppDir 'index.html') 'text/html; charset=utf-8'
        continue
      }
      if ($method -eq 'GET' -and $path -eq '/style.css') {
        Send-FileText $res (Join-Path $AppDir 'style.css') 'text/css; charset=utf-8'
        continue
      }
      if ($method -eq 'GET' -and $path -eq '/app.js') {
        Send-FileText $res (Join-Path $AppDir 'app.js') 'application/javascript; charset=utf-8'
        continue
      }
      if ($method -eq 'GET' -and $path -eq '/api/ping') {
        $everConnected = $true
        Send-Json $res @{ ok = $true }
        continue
      }
      if ($method -eq 'GET' -and $path -eq '/api/status') {
        $everConnected = $true
        $ff = Find-FFmpeg
        Send-Json $res @{ ok = $true; ffmpegReady = [bool]$ff; port = $port; version = (Get-CurrentVersion) }
        continue
      }
      if ($method -eq 'GET' -and $path -eq '/api/update/config') {
        $cfg = Get-UpdateConfig
        Send-Json $res @{
          ok = $true
          currentVersion = (Get-CurrentVersion)
          githubRepo = $cfg.githubRepo
          branch = $cfg.branch
          customManifestUrl = $cfg.customManifestUrl
          hasBackup = (Test-Path (Join-Path $BackupDir 'version.txt'))
        }
        continue
      }
      if ($method -eq 'POST' -and $path -eq '/api/update/config') {
        $sr = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
        $body = ($sr.ReadToEnd()) | ConvertFrom-Json
        $sr.Close()
        $newCfg = @{
          githubRepo = if ($body.githubRepo) { ([string]$body.githubRepo).Trim() } else { '' }
          branch = if ($body.branch) { ([string]$body.branch).Trim() } else { 'main' }
          customManifestUrl = if ($body.customManifestUrl) { ([string]$body.customManifestUrl).Trim() } else { '' }
        }
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($UpdateConfigPath, ($newCfg | ConvertTo-Json -Depth 4), $utf8NoBom)
        Send-Json $res @{ ok = $true }
        continue
      }
      if ($method -eq 'GET' -and $path -eq '/api/update/check') {
        $curVer = Get-CurrentVersion
        $cfg = Get-UpdateConfig
        $fetched = Fetch-RemoteManifest $cfg
        if (-not $fetched.ok) {
          Send-Json $res @{
            ok = $false
            configured = [bool]$fetched.configured
            currentVersion = $curVer
            hasBackup = (Test-Path (Join-Path $BackupDir 'version.txt'))
            error = $fetched.error
          }
          continue
        }
        $m = $fetched.manifest
        $remoteVer = [string]$m.version
        $cmp = Compare-SemVer $remoteVer $curVer
        $notesArr = @()
        if ($m.notes) { $notesArr = @($m.notes) }
        Send-Json $res @{
          ok = $true
          configured = $true
          currentVersion = $curVer
          latestVersion = $remoteVer
          hasUpdate = ($cmp -gt 0)
          releasedAt = if ($m.releasedAt) { [string]$m.releasedAt } else { '' }
          notes = $notesArr
          mirrorName = $fetched.mirror.name
          hasBackup = (Test-Path (Join-Path $BackupDir 'version.txt'))
        }
        continue
      }
      if ($method -eq 'POST' -and $path -eq '/api/update/apply') {
        $allowedFiles = @('index.html', 'style.css', 'app.js', 'server.ps1')
        $curVer = Get-CurrentVersion
        $cfg = Get-UpdateConfig
        $fetched = Fetch-RemoteManifest $cfg
        if (-not $fetched.ok) {
          Send-Json $res @{ ok = $false; error = $fetched.error } 400
          continue
        }
        $manifest = $fetched.manifest
        $baseUrl = $fetched.mirror.baseUrl
        $filesList = @($manifest.files)
        if ($filesList.Count -eq 0) {
          Send-Json $res @{ ok = $false; error = '远端 manifest 未包含文件清单' } 400
          continue
        }

        # 1. 先全部下载到内存/暂存并做严格 SHA-256 校验（任一失败绝不碰原文件）
        $staged = @()
        $ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        foreach ($fItem in $filesList) {
          $relPath = ([string]$fItem.path).Trim()
          if ($allowedFiles -notcontains $relPath) {
            Send-Json $res @{ ok = $false; error = "安全拦截：不允许更新非白名单文件 ($relPath)" } 400
            $staged = $null
            break
          }
          $fileUrl = $baseUrl + $relPath + "?t=$ts"
          $fileBytes = Download-Bytes $fileUrl 15000
          if ($fItem.sha256) {
            $actualHash = Get-Sha256Hex $fileBytes
            $expectHash = ([string]$fItem.sha256).Trim().ToLowerInvariant()
            if ($actualHash -ne $expectHash) {
              Send-Json $res @{ ok = $false; error = "校验失败：$relPath 文件不完整或哈希不匹配，已中止更新" } 400
              $staged = $null
              break
            }
          }
          $staged += @{ path = $relPath; bytes = $fileBytes }
        }
        if ($null -eq $staged) { continue }

        # 2. 备份当前版本到 app\_backup（支持一键无损回滚）
        if (-not (Test-Path $BackupDir)) { New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null }
        foreach ($af in $allowedFiles) {
          $srcF = Join-Path $AppDir $af
          if (Test-Path $srcF) { Copy-Item -Path $srcF -Destination (Join-Path $BackupDir $af) -Force }
        }
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText((Join-Path $BackupDir 'version.txt'), $curVer, $utf8NoBom)

        # 3. 写入新版本文件；任何写入异常立即从备份自动回滚
        $serverUpdated = $false
        try {
          foreach ($s in $staged) {
            [System.IO.File]::WriteAllBytes((Join-Path $AppDir $s.path), $s.bytes)
            if ($s.path -eq 'server.ps1') { $serverUpdated = $true }
          }
          [System.IO.File]::WriteAllText($VersionPath, ([string]$manifest.version).Trim(), $utf8NoBom)
        } catch {
          foreach ($af in $allowedFiles) {
            $bakF = Join-Path $BackupDir $af
            if (Test-Path $bakF) { Copy-Item -Path $bakF -Destination (Join-Path $AppDir $af) -Force }
          }
          [System.IO.File]::WriteAllText($VersionPath, $curVer, $utf8NoBom)
          Send-Json $res @{ ok = $false; error = "写入失败并已自动回滚至原版本：$($_.Exception.Message)" } 500
          continue
        }

        Send-Json $res @{
          ok = $true
          previousVersion = $curVer
          newVersion = ([string]$manifest.version).Trim()
          updatedFiles = @($staged | ForEach-Object { $_.path })
          serverUpdated = $serverUpdated
          mirrorName = $fetched.mirror.name
        }
        continue
      }
      if ($method -eq 'POST' -and $path -eq '/api/update/rollback') {
        $bakVerPath = Join-Path $BackupDir 'version.txt'
        if (-not (Test-Path $bakVerPath)) {
          Send-Json $res @{ ok = $false; error = '暂无可恢复的上一个版本备份' } 400
          continue
        }
        $allowedFiles = @('index.html', 'style.css', 'app.js', 'server.ps1')
        foreach ($af in $allowedFiles) {
          $bakF = Join-Path $BackupDir $af
          if (Test-Path $bakF) { Copy-Item -Path $bakF -Destination (Join-Path $AppDir $af) -Force }
        }
        $oldVer = ([System.IO.File]::ReadAllText($bakVerPath, [System.Text.Encoding]::UTF8)).Trim()
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($VersionPath, $oldVer, $utf8NoBom)
        Send-Json $res @{ ok = $true; restoredVersion = $oldVer }
        continue
      }
      if ($method -eq 'GET' -and $path -eq '/api/fonts') {
        $json = Get-InstalledChineseFontsJson
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
        $res.StatusCode = 200; $res.ContentType = 'application/json; charset=utf-8'
        $res.AddHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length); $res.OutputStream.Close()
        continue
      }
      if ($method -eq 'GET' -and $path -eq '/api/prefs') {
        if (Test-Path $PrefsPath) {
          Send-FileText $res $PrefsPath 'application/json; charset=utf-8'
        } else {
          Send-Json $res @{ pinned = @(); order = @() }
        }
        continue
      }
      if ($method -eq 'POST' -and $path -eq '/api/prefs') {
        $sr = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
        $raw = $sr.ReadToEnd()
        $sr.Close()
        # 校验合法 JSON 后写入本地文件
        $null = $raw | ConvertFrom-Json
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($PrefsPath, $raw, $utf8NoBom)
        Send-Json $res @{ ok = $true }
        continue
      }
      if ($method -eq 'POST' -and $path -eq '/api/shutdown') {
        Send-Json $res @{ ok = $true }
        $running = $false
        continue
      }

      if ($method -eq 'POST' -and $path -eq '/api/upload') {
        $ext = Sanitize-Ext $req.QueryString['ext']
        $id = [Guid]::NewGuid().ToString('N').Substring(0, 12)
        $destPath = Join-Path $TempDir ("up_${id}.${ext}")
        $fs = [System.IO.File]::OpenWrite($destPath)
        try { $req.InputStream.CopyTo($fs) } finally { $fs.Close() }
        $size = (Get-Item $destPath).Length
        $ff = Find-FFmpeg
        $info = if ($ff) { Get-MediaInfo $ff $destPath } else { @{ duration = 0; hasAudio = $false; hasVideo = $false } }
        $fileRegistry[$id] = @{ path = $destPath; ext = $ext; size = $size; duration = $info.duration; hasAudio = $info.hasAudio; hasVideo = $info.hasVideo }
        Send-Json $res @{ ok = $true; fileId = $id; size = $size; duration = [Math]::Round($info.duration, 2); hasAudio = $info.hasAudio; hasVideo = $info.hasVideo }
        continue
      }

      if ($method -eq 'POST' -and $path -eq '/api/process') {
        $ff = Find-FFmpeg
        if (-not $ff) { Send-Json $res @{ ok = $false; error = '未找到 bin\ffmpeg.exe 引擎' } 400; continue }
        $sr = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
        $body = ($sr.ReadToEnd()) | ConvertFrom-Json
        $sr.Close()

        $task = [string]$body.task; $fileId = [string]$body.fileId
        if (-not $fileRegistry.ContainsKey($fileId)) { Send-Json $res @{ ok = $false; error = '找不到源文件，请重新拖入' } 400; continue }
        $inFile = $fileRegistry[$fileId]; $inPath = $inFile.path
        $outId = [Guid]::NewGuid().ToString('N').Substring(0, 12)
        $outExt = 'mp4'
        $argsList = @('-y', '-hide_banner', '-loglevel', 'error')

        switch ($task) {
          'to_mp3' {
            $outExt = 'mp3'
            $br = if ($body.bitrate -match '^(128k|192k|256k|320k)$') { $body.bitrate } else { '192k' }
            $gain = if ($body.gainDb) { [Math]::Max(-15, [Math]::Min(20, [int]$body.gainDb)) } else { 0 }
            $argsList += @('-i', "`"$inPath`"", '-vn')
            if ($gain -ne 0) { $argsList += @('-af', "`"volume=${gain}dB`"") }
            $argsList += @('-c:a', 'libmp3lame', '-b:a', $br)
          }
          'extract_mp3' {
            $outExt = 'mp3'
            $br = if ($body.bitrate -match '^(128k|192k|256k|320k)$') { $body.bitrate } else { '192k' }
            $gain = if ($body.gainDb) { [Math]::Max(-15, [Math]::Min(20, [int]$body.gainDb)) } else { 0 }
            $argsList += @('-i', "`"$inPath`"", '-vn')
            if ($gain -ne 0) { $argsList += @('-af', "`"volume=${gain}dB`"") }
            $argsList += @('-c:a', 'libmp3lame', '-b:a', $br)
          }
          'to_mp4' {
            $outExt = 'mp4'
            $crf = if ($body.crf) { [Math]::Max(18, [Math]::Min(35, [int]$body.crf)) } else { 23 }
            $maxH = if ($body.maxHeight) { [int]$body.maxHeight } else { 0 }
            $argsList += @('-i', "`"$inPath`"")
            if ($maxH -gt 0) { $argsList += @('-vf', "`"scale=-2:'min($maxH,ih)'`"") }
            $argsList += @('-c:v', 'libx264', '-preset', 'veryfast', '-crf', "$crf", '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart')
          }
          'compress_video' {
            $outExt = 'mp4'
            $cmode = [string]$body.compressMode
            $maxH = if ($body.maxHeight) { [int]$body.maxHeight } else { 0 }
            $argsList += @('-i', "`"$inPath`"")
            if ($maxH -gt 0) { $argsList += @('-vf', "`"scale=-2:'min($maxH,ih)'`"") }
            if ($cmode -eq 'target') {
              $targetMB = [Math]::Max(1.0, [double]$body.targetMB)
              $dur = [Math]::Max(1.0, [double]$inFile.duration)
              $aKbps = if ($inFile.hasAudio) { 96 } else { 0 }
              $vKbps = [Math]::Max(120, [int](($targetMB * 8192.0 * 0.92) / $dur - $aKbps))
              $argsList += @('-c:v', 'libx264', '-preset', 'veryfast', '-b:v', "${vKbps}k", '-maxrate', "${vKbps}k", '-bufsize', "$($vKbps * 2)k", '-pix_fmt', 'yuv420p')
              if ($inFile.hasAudio) { $argsList += @('-c:a', 'aac', '-b:a', '96k') } else { $argsList += @('-an') }
              $argsList += @('-movflags', '+faststart')
            } else {
              $crf = if ($body.crf) { [Math]::Max(18, [Math]::Min(38, [int]$body.crf)) } else { 28 }
              $argsList += @('-c:v', 'libx264', '-preset', 'veryfast', '-crf', "$crf", '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart')
            }
          }
          'video_edit' {
            $outExt = 'mp4'
            $mute = [bool]$body.mute
            $speed = if ($body.speed) { [Math]::Max(0.5, [Math]::Min(4.0, [double]$body.speed)) } else { 1.0 }
            $rotate = [string]$body.rotate
            $bgmId = [string]$body.bgmFileId
            $hasBgm = ($bgmId -and $fileRegistry.ContainsKey($bgmId))
            $argsList += @('-i', "`"$inPath`"")
            if ($hasBgm) { $argsList += @('-stream_loop', '-1', '-i', "`"$($fileRegistry[$bgmId].path)`"") }
            $vf = @()
            if ($rotate -eq 'cw90') { $vf += 'transpose=1' } elseif ($rotate -eq 'ccw90') { $vf += 'transpose=2' } elseif ($rotate -eq '180') { $vf += 'transpose=1,transpose=1' }
            if ([Math]::Abs($speed - 1.0) -gt 0.01) { $vf += ('setpts={0:F4}*PTS' -f (1.0 / $speed)) }
            $vf += 'scale=trunc(iw/2)*2:trunc(ih/2)*2'
            $argsList += @('-vf', "`"$($vf -join ',')`"")
            if ($hasBgm) {
              $argsList += @('-map', '0:v:0', '-map', '1:a:0', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart')
            } elseif ($mute -or (-not $inFile.hasAudio)) {
              $argsList += @('-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart')
            } else {
              if ([Math]::Abs($speed - 1.0) -gt 0.01) { $argsList += @('-af', "`"$(Build-AtempoFilter $speed)`"") }
              $argsList += @('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart')
            }
          }
          'trim' {
            $st = Safe-Time ([string]$body.startTime); $et = Safe-Time ([string]$body.endTime)
            $isAudio = (-not $inFile.hasVideo) -or ([string]$body.outputType -eq 'mp3')
            $outExt = if ($isAudio) { 'mp3' } else { 'mp4' }
            if ($st) { $argsList += @('-ss', $st) }
            $argsList += @('-i', "`"$inPath`"")
            if ($et) { $argsList += @('-to', $et) }
            if ($isAudio) { $argsList += @('-vn', '-c:a', 'libmp3lame', '-b:a', '192k') }
            else { $argsList += @('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart') }
          }
          default { Send-Json $res @{ ok = $false; error = "未知任务: $task" } 400; continue }
        }

        $outPath = Join-Path $TempDir ("out_${outId}.${outExt}")
        $argsList += "`"$outPath`""
        $r = Run-FFmpeg $ff ($argsList -join ' ')
        $lastActivity = [DateTime]::UtcNow
        if ($r.exitCode -ne 0 -or -not (Test-Path $outPath)) {
          Send-Json $res @{ ok = $false; error = (if ($r.stderr) { $r.stderr.Trim() } else { '转码失败' }) } 500
          continue
        }
        $outSize = (Get-Item $outPath).Length
        $fileRegistry[$outId] = @{ path = $outPath; ext = $outExt; size = $outSize }
        Send-Json $res @{ ok = $true; outputId = $outId; ext = $outExt; size = $outSize }
        continue
      }

      if ($method -eq 'GET' -and $path -eq '/api/download') {
        $id = [string]$req.QueryString['id']; $dlName = [string]$req.QueryString['name']
        if (-not $fileRegistry.ContainsKey($id)) { $res.StatusCode = 404; $res.Close(); continue }
        $it = $fileRegistry[$id]
        if (-not (Test-Path $it.path)) { $res.StatusCode = 404; $res.Close(); continue }
        if (-not $dlName) { $dlName = "output.$($it.ext)" }
        $res.StatusCode = 200
        $res.ContentType = if ($it.ext -eq 'mp3') { 'audio/mpeg' } elseif ($it.ext -eq 'mp4') { 'video/mp4' } else { 'application/octet-stream' }
        $res.AddHeader('Content-Disposition', "attachment; filename=`"output.$($it.ext)`"; filename*=UTF-8''$([System.Uri]::EscapeDataString($dlName))")
        $res.ContentLength64 = (Get-Item $it.path).Length
        $fs = [System.IO.File]::OpenRead($it.path)
        try { $fs.CopyTo($res.OutputStream) } finally { $fs.Close(); $res.OutputStream.Close() }
        continue
      }

      $res.StatusCode = 404; $res.Close()
    } catch {
      try { Send-Json $res @{ ok = $false; error = $_.Exception.Message } 500 } catch {}
    }
  }
} finally {
  $listener.Stop(); $listener.Close()
  try {
    if (Test-Path $ActivePortFile) {
      $cur = ([System.IO.File]::ReadAllText($ActivePortFile)).Trim()
      if ($cur -eq "$port") { Remove-Item $ActivePortFile -Force -ErrorAction SilentlyContinue }
    }
  } catch {}
  try { Remove-Item -Path (Join-Path $TempDir '*') -Force -ErrorAction SilentlyContinue } catch {}
}
