try {
    Stop-Process -Name "POS Platform" -Force -ErrorAction SilentlyContinue
} catch {}

$installerPath = Join-Path (Get-Location) "release\POS Platform Setup 0.1.0.exe"
Write-Host "Running installer: $installerPath"

$proc = Start-Process -FilePath $installerPath -ArgumentList "/S" -PassThru -Wait
Write-Host "Installer finished with ExitCode: $($proc.ExitCode)"

$installedAsar = "$env:LOCALAPPDATA\Programs\pos-platform\resources\app.asar"
if (Test-Path $installedAsar) {
    $item = Get-Item $installedAsar
    Write-Host "Installed app.asar found:"
    Write-Host "  Path: $($item.FullName)"
    Write-Host "  LastWriteTime (UTC): $($item.LastWriteTimeUtc.ToString('o'))"
    Write-Host "  Size (bytes): $($item.Length)"
} else {
    Write-Host "ERROR: Installed app.asar NOT found at $installedAsar"
}
