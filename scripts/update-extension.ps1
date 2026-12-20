<#
.SYNOPSIS
    Atualiza a pasta local da extensao Atoll (Chromium / Opera GX / Edge / Brave)
    a partir da ultima GitHub Release, preservando o caminho da pasta para manter
    o ID da extensao e o IndexedDB intactos.

.EXAMPLE
    .\scripts\update-extension.ps1 -Repo "meu-usuario/atoll-extension" -TargetDir "C:\Atoll\extension"
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$Repo = "SEU_USUARIO/atoll-extension",

    [Parameter(Mandatory = $false)]
    [string]$TargetDir = ".\atoll-extension"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Enforce TLS 1.2+ for GitHub API on Windows PowerShell 5.1
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch {
    # PowerShell 7+ manages TLS automatically
}

$CleanRepo = $Repo.Trim().Trim("/")
if ([string]::IsNullOrWhiteSpace($CleanRepo) -or $CleanRepo -match "SEU_USUARIO") {
    throw "Informe o repositorio GitHub valido via -Repo 'usuario/repositorio'."
}

$Headers = @{
    "Accept"     = "application/vnd.github+json"
    "User-Agent" = "Atoll-Extension-Updater"
}

$ApiUrl = "https://api.github.com/repos/$CleanRepo/releases/latest"
Write-Host "Consultando ultima release em $CleanRepo..." -ForegroundColor Cyan

$Release = Invoke-RestMethod -Uri $ApiUrl -Headers $Headers -Method Get
$TagName = [string]$Release.tag_name
if ([string]::IsNullOrWhiteSpace($TagName)) {
    throw "A release retornada pelo GitHub nao possui tag_name."
}
$DisplayTag = if ($TagName -match "^[vV]") { $TagName } else { "v$TagName" }

$Assets = @($Release.assets)
$ZipAsset = $Assets | Where-Object { $_.name -like "Atoll-chromium-*.zip" } | Select-Object -First 1
if (-not $ZipAsset) {
    $ZipAsset = $Assets | Where-Object { $_.name -like "*.zip" } | Select-Object -First 1
}
if (-not $ZipAsset -or [string]::IsNullOrWhiteSpace($ZipAsset.browser_download_url)) {
    throw "Nenhum arquivo .zip encontrado na release $DisplayTag."
}

$RunId = [Guid]::NewGuid().ToString("N")
$TempZip = Join-Path $env:TEMP "atoll-update-$RunId.zip"
$StagingDir = Join-Path $env:TEMP "atoll-staging-$RunId"

try {
    Write-Host "Baixando $($ZipAsset.name)..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $ZipAsset.browser_download_url -Headers $Headers -OutFile $TempZip

    New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null
    Expand-Archive -Path $TempZip -DestinationPath $StagingDir -Force

    # Detect whether the zip extracts directly to manifest.json or inside a single root subfolder
    $SourceRoot = $StagingDir
    if (-not (Test-Path (Join-Path $StagingDir "manifest.json"))) {
        $TopDirs = @(Get-ChildItem -Path $StagingDir -Directory)
        $TopFiles = @(Get-ChildItem -Path $StagingDir -File)
        if ($TopFiles.Count -eq 0 -and $TopDirs.Count -eq 1) {
            $SourceRoot = $TopDirs[0].FullName
        }
    }

    if (-not (Test-Path (Join-Path $SourceRoot "manifest.json"))) {
        throw "O arquivo .zip baixado nao contem manifest.json valido. Operacao abortada sem alterar '$TargetDir'."
    }

    if (-not (Test-Path $TargetDir)) {
        New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
    }
    $ResolvedTarget = (Resolve-Path $TargetDir).Path

    # Clean old files inside TargetDir while keeping the directory itself (preserves folder path & Extension ID)
    Get-ChildItem -Path $ResolvedTarget -Force | Remove-Item -Recurse -Force
    Copy-Item -Path (Join-Path $SourceRoot "*") -Destination $ResolvedTarget -Recurse -Force

    Write-Host "Atoll atualizado para $DisplayTag! Clique em Recarregar na extensão." -ForegroundColor Green
}
finally {
    if (Test-Path $TempZip) {
        Remove-Item -Path $TempZip -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path $StagingDir) {
        Remove-Item -Path $StagingDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
