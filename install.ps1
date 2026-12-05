# Installs the standalone kerf binary on Windows: no Node needed.
#
#   irm https://kerfcss.dev/install.ps1 | iex
#
# Settings, as environment variables:
#   $env:KERF_VERSION = "0.8.0"     a version (default: the latest release)
#   $env:KERF_INSTALL = "C:\kerf"   where it goes (default: %USERPROFILE%\.kerf)
#   $env:KERF_DOWNLOAD_BASE = "…"   a mirror of the release files
#
# Run it again to update.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$repo = "SourceCodeSpain/kerf"
$install = if ($env:KERF_INSTALL) { $env:KERF_INSTALL } else { Join-Path $env:USERPROFILE ".kerf" }
$bin = Join-Path $install "bin"

if (-not [Environment]::Is64BitOperatingSystem) {
  throw "kerf install: no 32-bit Windows binary; install with npm instead: npm i -D @kerfcss/kerf"
}
$base = if ($env:KERF_DOWNLOAD_BASE) {
  $env:KERF_DOWNLOAD_BASE
} elseif ($env:KERF_VERSION) {
  "https://github.com/$repo/releases/download/v$($env:KERF_VERSION.TrimStart('v'))"
} else {
  "https://github.com/$repo/releases/latest/download"
}

$archive = "kerf-windows-x64.zip"
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("kerf-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  Write-Host "Downloading $archive..."
  Invoke-WebRequest "$base/$archive" -OutFile (Join-Path $tmp $archive) -UseBasicParsing
  Invoke-WebRequest "$base/SHA256SUMS" -OutFile (Join-Path $tmp "SHA256SUMS") -UseBasicParsing

  # Check the download against the release's checksums.
  $line = Get-Content (Join-Path $tmp "SHA256SUMS") | Where-Object { $_ -match " $([regex]::Escape($archive))$" }
  $want = ($line -split " ")[0]
  $got = (Get-FileHash (Join-Path $tmp $archive) -Algorithm SHA256).Hash.ToLower()
  if (-not $want -or $want -ne $got) { throw "kerf install: the download doesn't match its checksum; try again" }

  Expand-Archive (Join-Path $tmp $archive) -DestinationPath $tmp -Force
  New-Item -ItemType Directory -Path $bin -Force | Out-Null
  Move-Item (Join-Path $tmp "kerf.exe") (Join-Path $bin "kerf.exe") -Force
} finally {
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

$version = & (Join-Path $bin "kerf.exe") --version
Write-Host "kerf $version installed in $bin"

# Add the folder to the user's PATH, once.
$path = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not (($path -split ";") -contains $bin)) {
  $new = if ($path) { "$($path.TrimEnd(';'));$bin" } else { $bin }
  [Environment]::SetEnvironmentVariable("Path", $new, "User")
  $env:Path = "$env:Path;$bin"
  Write-Host "Added $bin to your PATH. Open a new terminal to use kerf."
}
