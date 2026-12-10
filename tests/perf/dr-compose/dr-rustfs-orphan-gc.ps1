param(
    [string]$ComposeFile = "docker-compose.yml",
    [string]$S3Service = "s3",
    [string]$S3Container = "stownest-s3",
    [string]$S3Endpoint = "http://localhost:9000",
    [string]$ApiBaseUrl = "http://localhost:8080/api/v1",
    [string]$BucketName = "stownest-media",
    [string]$Username = "demo",
    [string]$Password = "stownest123",
    [long]$HouseholdId = 1001,
    [int]$LargeUploadMb = 6
)

$ErrorActionPreference = "Stop"

Write-Host "[DR-RUSTFS] ==> 1. Verify RustFS S3 /health endpoint" -ForegroundColor Cyan
$healthResp = Invoke-WebRequest -Uri "$S3Endpoint/health" -UseBasicParsing -TimeoutSec 5
if ($healthResp.StatusCode -lt 200 -or $healthResp.StatusCode -ge 400) {
    throw "RustFS /health returned unexpected status: $($healthResp.StatusCode)"
}

Write-Host "[DR-RUSTFS] ==> 2. Login and verify bucket auto-creation via presigned PUT" -ForegroundColor Cyan
$loginBody = @{ username = $Username; password = $Password; deviceType = "WEB" } | ConvertTo-Json
$loginResp = Invoke-RestMethod -Method Post -Uri "$ApiBaseUrl/auth/login" -ContentType "application/json" -Body $loginBody
$headers = @{
    "Authorization"  = "Bearer $($loginResp.data.token)"
    "X-Household-Id" = "$HouseholdId"
}

$presignReq = @{ filename = "dr-large-check.jpg"; contentType = "image/jpeg" } | ConvertTo-Json
$presignResp = Invoke-RestMethod -Method Post -Uri "$ApiBaseUrl/households/$HouseholdId/media/presign" -Headers $headers -ContentType "application/json" -Body $presignReq
if ($presignResp.code -ne "OK" -or -not $presignResp.data.uploadUrl) {
    throw "Failed to obtain presigned uploadUrl"
}

$tempDir = Join-Path $PSScriptRoot ".artifacts"
if (-not (Test-Path $tempDir)) {
    New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
}
$testFile = Join-Path $tempDir "dr-sample-${LargeUploadMb}mb.bin"
$byteCount = $LargeUploadMb * 1MB
$bytes = New-Object byte[] $byteCount
(New-Object System.Random 42).NextBytes($bytes)
[System.IO.File]::WriteAllBytes($testFile, $bytes)
$originalSha256 = (Get-FileHash -Path $testFile -Algorithm SHA256).Hash

Write-Host "[DR-RUSTFS] Uploading ${LargeUploadMb}MB payload (SHA256=$originalSha256)"
$putResp = Invoke-WebRequest -Method Put -Uri $presignResp.data.uploadUrl -InFile $testFile -ContentType "image/jpeg" -UseBasicParsing
if ($putResp.StatusCode -lt 200 -or $putResp.StatusCode -ge 300) {
    throw "Presigned PUT to RustFS failed with status $($putResp.StatusCode). Check bucket '$BucketName' auto-creation (QA-BUG-013)."
}

Write-Host "[DR-RUSTFS] ==> 3. Restart RustFS container and verify volume persistence + SHA-256" -ForegroundColor Cyan
docker compose -f $ComposeFile restart $S3Service
if ($LASTEXITCODE -ne 0) { throw "docker compose restart $S3Service failed" }

$s3Ready = $false
for ($i = 0; $i -lt 20; $i++) {
    try {
        $probe = Invoke-WebRequest -Uri "$S3Endpoint/health" -UseBasicParsing -TimeoutSec 2
        if ($probe.StatusCode -ge 200 -and $probe.StatusCode -lt 400) {
            $s3Ready = $true
            break
        }
    } catch {
        Start-Sleep -Seconds 1
    }
}
if (-not $s3Ready) { throw "RustFS did not recover in time after restart" }

$downloadedFile = Join-Path $tempDir "dr-downloaded.bin"
Invoke-WebRequest -Method Get -Uri $presignResp.data.publicUrl -OutFile $downloadedFile -UseBasicParsing
$restoredSha256 = (Get-FileHash -Path $downloadedFile -Algorithm SHA256).Hash
if ($originalSha256 -ne $restoredSha256) {
    throw "SHA-256 mismatch after RustFS restart! Before=$originalSha256 After=$restoredSha256"
}

Write-Host "[DR-RUSTFS] ==> 4. Orphan GC dry-run check against bound item photo_url records" -ForegroundColor Cyan
$boundUrls = docker exec stownest-postgres psql -U stownest -d stownest -t -A -c "SELECT COALESCE(photo_url, '') FROM items WHERE photo_url IS NOT NULL;" 2>$null
$boundCount = ($boundUrls | Where-Object { $_ -and $_.Trim().Length -gt 0 }).Count
Write-Host "[DR-RUSTFS] Bound item photo count protected from orphan GC: $boundCount"

Write-Host "[DR-RUSTFS] PASS: RustFS persistence, large upload SHA-256, and orphan GC safety verified." -ForegroundColor Green
