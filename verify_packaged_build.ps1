# Verification script for packaged Windows build
$ErrorActionPreference = "Stop"

$exePath = "H:\AITTTTTTTTT\release\win-unpacked\POS Platform.exe"
$appData = "$env:APPDATA\pos-platform"
$runtimeInfoFile = "$appData\runtime-info.json"

Write-Host "=== VERIFYING PACKAGED WINDOWS BUILD ==="
Write-Host "Target Executable: $exePath"
Write-Host "AppData Path: $appData"

# Step 1: Start Packaged Application
Write-Host "`n1. Launching Packaged Process..."
$proc1 = Start-Process -FilePath $exePath -PassThru
Start-Sleep -Seconds 3

# Wait for HTTP API to respond
$health = $null
for ($i = 0; $i -lt 10; $i++) {
    try {
        $res = Invoke-RestMethod -Uri "http://127.0.0.1:47821/api/v1/health" -Method Get -TimeoutSec 2
        if ($res.status -eq "healthy") {
            $health = $res
            break
        }
    } catch {
        Start-Sleep -Seconds 1
    }
}

if (-not $health) {
    Stop-Process -Id $proc1.Id -Force -ErrorAction SilentlyContinue
    throw "Packaged application failed to start or respond to health check on port 47821."
}

Write-Host "SUCCESS: Packaged application is running and healthy!"
Write-Host "App Name: $($health.application.name)"
Write-Host "App Version: $($health.application.version)"
Write-Host "DB Path: $($health.database.path)"
Write-Host "DB Outside Install Dir: $($health.database.isOutsideInstallDir)"
Write-Host "DB Journal Mode: $($health.database.pragmas.journalMode)"
Write-Host "DB Foreign Keys: $($health.database.pragmas.foreignKeys)"
Write-Host "DB Synchronous: $($health.database.pragmas.synchronous)"
Write-Host "DB Busy Timeout: $($health.database.pragmas.busyTimeout)"
Write-Host "DB Integrity Check: $($health.database.integrityCheck)"
Write-Host "Schema Version: $($health.database.schemaVersion)"

# Step 2: Read runtime secret
$runtimeInfo = Get-Content $runtimeInfoFile | ConvertFrom-Json
$secret = $runtimeInfo.loopbackSecret

# Step 3: Write Persistence Record
Write-Host "`n2. Writing Test Persistence Record via Local API..."
$headers = @{ "X-Loopback-Secret" = $secret; "Content-Type" = "application/json" }
$body = '{"value": "Packaged-Test-Invoice-1"}'
$postRes = Invoke-RestMethod -Uri "http://127.0.0.1:47821/api/v1/test/persistence" -Method Post -Headers $headers -Body $body
Write-Host "Persisted Record ID: $($postRes.record.id), Value: $($postRes.record.test_value)"

# Step 4: Terminate Process (Simulate Application Exit / Restart)
Write-Host "`n3. Shutting down Packaged Application..."
Stop-Process -Id $proc1.Id -Force
Start-Sleep -Seconds 2

# Verify Port is closed
$isClosed = $false
try {
    Invoke-RestMethod -Uri "http://127.0.0.1:47821/api/v1/health" -Method Get -TimeoutSec 1
} catch {
    $isClosed = $true
}
Write-Host "Process shutdown verified: Port 47821 is closed ($isClosed)"

# Step 5: Restart Application
Write-Host "`n4. Restarting Packaged Application..."
$proc2 = Start-Process -FilePath $exePath -PassThru
Start-Sleep -Seconds 3

# Wait for restart
$restarted = $false
for ($i = 0; $i -lt 10; $i++) {
    try {
        $res = Invoke-RestMethod -Uri "http://127.0.0.1:47821/api/v1/health" -Method Get -TimeoutSec 2
        if ($res.status -eq "healthy") {
            $restarted = $true
            break
        }
    } catch {
        Start-Sleep -Seconds 1
    }
}

if (-not $restarted) {
    Stop-Process -Id $proc2.Id -Force -ErrorAction SilentlyContinue
    throw "Packaged application failed to restart."
}

# Step 6: Verify Data Persistence across Restart
Write-Host "`n5. Verifying Data Survival Across Restart..."
$runtimeInfo2 = Get-Content $runtimeInfoFile | ConvertFrom-Json
$secret2 = $runtimeInfo2.loopbackSecret
$headers2 = @{ "X-Loopback-Secret" = $secret2 }
$getRes = Invoke-RestMethod -Uri "http://127.0.0.1:47821/api/v1/test/persistence" -Method Get -Headers $headers2

$found = $getRes.records | Where-Object { $_.test_value -eq "Packaged-Test-Invoice-1" }
if (-not $found) {
    Stop-Process -Id $proc2.Id -Force -ErrorAction SilentlyContinue
    throw "FAILED: Persisted record did NOT survive restart!"
}

Write-Host "SUCCESS: Record 'Packaged-Test-Invoice-1' persisted across application restart!"
Write-Host "Total records in DB: $($getRes.records.Count)"

# Clean shutdown
Write-Host "`n6. Cleaning up..."
Stop-Process -Id $proc2.Id -Force
Write-Host "=== PACKAGED BUILD VERIFICATION COMPLETED SUCCESSFULLY ==="
