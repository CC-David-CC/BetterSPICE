# BetterSPICE language packs: installs packs into the desktop app's packs folder. No admin rights.
#   All packs:  irm https://github.com/arwidcool/BetterSPICE/releases/download/language-packs/install-pack.ps1 | iex
#   One pack:   & ([scriptblock]::Create((irm <same address>))) pl
# BSPICE_PACKS_URL: another address or a local folder to read the packs from.
param([string[]]$Pack)
$ErrorActionPreference = 'Stop'
$base = if ($env:BSPICE_PACKS_URL) { $env:BSPICE_PACKS_URL.TrimEnd('/', '\') } else { 'https://github.com/arwidcool/BetterSPICE/releases/download/language-packs' }
$root = if ($env:APPDATA) { $env:APPDATA } else { Join-Path $HOME '.config' }
$dir = Join-Path $root 'BetterSPICE\lang'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('bspice-packs-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
function Get-Asset($name, $to) {
    if ($base -match '^https?://') { Invoke-WebRequest -UseBasicParsing -Uri "$base/$name" -OutFile $to }
    else { Copy-Item -LiteralPath (Join-Path $base $name) -Destination $to }
}
try {
    Get-Asset 'packs.tsv' (Join-Path $tmp 'packs.tsv')
    $index = @{}
    foreach ($line in Get-Content -LiteralPath (Join-Path $tmp 'packs.tsv')) {
        $f = $line -split "`t"
        if ($f.Count -ge 3) { $index[$f[0]] = $f[2] }
    }
    if (-not $Pack -or $Pack -contains 'all') { $Pack = @($index.Keys | Sort-Object) }
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    foreach ($id in $Pack) {
        if (-not $index.ContainsKey($id)) { throw "No pack named $id. Packs: $(($index.Keys | Sort-Object) -join ', ')." }
        $file = Join-Path $tmp "$id.json"
        Get-Asset "$id.json" $file
        $sum = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLower()
        if ($sum -ne $index[$id]) { throw "$id.json failed the checksum. Nothing installed for it." }
        Move-Item -Force -LiteralPath $file -Destination (Join-Path $dir "$id.json")
        Write-Host "Installed $id -> $(Join-Path $dir "$id.json")"
    }
    Write-Host 'Open Languages in BetterSPICE. The packs are in the list.'
}
finally { Remove-Item -Recurse -Force -LiteralPath $tmp -ErrorAction SilentlyContinue }
