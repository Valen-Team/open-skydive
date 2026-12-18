# One-line installer for Open Skydive on 64-bit Windows.
# Usage: irm https://raw.githubusercontent.com/Valen-Team/open-skydive/main/scripts/install.ps1 | iex
function Install-OpenSkydive {
  [CmdletBinding()]
  param(
    [string]$Version = $env:SKYDIVE_VERSION,
    [string]$BaseUrl = $(if ($env:SKYDIVE_RELEASE_BASE_URL) { $env:SKYDIVE_RELEASE_BASE_URL } else { 'https://github.com/Valen-Team/open-skydive/releases' }),
    [string]$Mirror = $env:SKYDIVE_GITHUB_MIRROR,
    [switch]$DryRun
  )

  $ErrorActionPreference = 'Stop'
  if (-not [Environment]::Is64BitOperatingSystem) {
    throw 'Open Skydive requires 64-bit Windows (x64).'
  }
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  } catch {}

  function ConvertTo-MirrorUrl([string]$Url) {
    if ([string]::IsNullOrWhiteSpace($Mirror)) { return $Url }
    return ($Mirror.TrimEnd('/') + '/' + $Url)
  }

  $BaseUrl = $BaseUrl.TrimEnd('/')
  $AssetName = $null
  $AssetUrl = $null
  $ExpectedSha = $null

  if (-not [string]::IsNullOrWhiteSpace($Version)) {
    if ($Version -notmatch '^\d+\.\d+\.\d+$') {
      throw "Invalid version '$Version' (expected X.Y.Z)."
    }
  } else {
    try {
      $manifestRaw = Invoke-RestMethod -Uri (ConvertTo-MirrorUrl "$BaseUrl/latest/download/latest.json") -UseBasicParsing -TimeoutSec 20
      $winAsset = $manifestRaw.assets.'win32-x64-exe'
      if ($manifestRaw.version -match '^\d+\.\d+\.\d+$' -and $winAsset -and $winAsset.name -and $winAsset.url -and $winAsset.sha256 -match '^[0-9a-fA-F]{64}$') {
        $Version = $manifestRaw.version
        $AssetName = [string]$winAsset.name
        $AssetUrl = [string]$winAsset.url
        $ExpectedSha = ([string]$winAsset.sha256).ToLowerInvariant()
      }
    } catch {}
  }

  if ([string]::IsNullOrWhiteSpace($Version)) {
    $req = [System.Net.HttpWebRequest]::Create((ConvertTo-MirrorUrl "$BaseUrl/latest"))
    $req.Method = 'HEAD'
    $req.AllowAutoRedirect = $true
    $resp = $req.GetResponse()
    try {
      $finalUri = $resp.ResponseUri.AbsoluteUri
    } finally {
      $resp.Close()
    }
    if ($finalUri -match '/tag/v(\d+\.\d+\.\d+)$') {
      $Version = $Matches[1]
    } else {
      throw "Could not determine the latest Open Skydive release from $BaseUrl/latest."
    }
  }

  if ([string]::IsNullOrWhiteSpace($AssetName)) {
    $AssetName = "Open-Skydive-$Version-windows-x64.exe"
    $AssetUrl = "$BaseUrl/download/v$Version/$AssetName"
  }

  if ([string]::IsNullOrWhiteSpace($ExpectedSha)) {
    $sumUrl = ConvertTo-MirrorUrl "$AssetUrl.sha256"
    $sumLine = (Invoke-WebRequest -Uri $sumUrl -UseBasicParsing -TimeoutSec 20).Content
    if ($sumLine -is [byte[]]) {
      $sumLine = [System.Text.Encoding]::UTF8.GetString($sumLine)
    }
    $firstToken = (($sumLine -split '\s+')[0]).Trim().ToLowerInvariant()
    if ($firstToken -notmatch '^[0-9a-f]{64}$') {
      throw "Invalid SHA-256 sidecar from $sumUrl"
    }
    $ExpectedSha = $firstToken
  }

  $DownloadUrl = ConvertTo-MirrorUrl $AssetUrl
  $InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\Open Skydive'

  if ($DryRun) {
    Write-Output "version=$Version"
    Write-Output "asset=$AssetName"
    Write-Output "url=$DownloadUrl"
    Write-Output "sha256=$ExpectedSha"
    Write-Output "install_dir=$InstallDir"
    return
  }

  $TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("open-skydive-install-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $TempDir -Force | Out-Null
  try {
    $InstallerPath = Join-Path $TempDir $AssetName
    Write-Host "Downloading Open Skydive v$Version ($AssetName)..."
    Invoke-WebRequest -Uri $DownloadUrl -OutFile $InstallerPath -UseBasicParsing
    $ActualSha = (Get-FileHash -LiteralPath $InstallerPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($ActualSha -ne $ExpectedSha) {
      throw "SHA-256 mismatch for $AssetName (expected $ExpectedSha, got $ActualSha)."
    }
    Write-Host "Verified SHA-256: $ActualSha"
    try { Unblock-File -LiteralPath $InstallerPath -ErrorAction SilentlyContinue } catch {}
    $Proc = Start-Process -FilePath $InstallerPath -ArgumentList '/S' -Wait -PassThru
    if ($Proc.ExitCode -ne 0) {
      throw "Installer exited with code $($Proc.ExitCode)."
    }
    $InstalledExe = Join-Path $InstallDir 'Open Skydive.exe'
    if (-not (Test-Path -LiteralPath $InstalledExe)) {
      throw "Expected executable was not found at $InstalledExe."
    }
    Write-Host "Installed Open Skydive v$Version to $InstallDir"
    Write-Host "Launch from Start -> Open Skydive, or run: `"$InstalledExe`""
  } finally {
    Remove-Item -LiteralPath $TempDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Install-OpenSkydive @args
