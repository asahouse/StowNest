param(
    [string]$ComposeFile = "docker-compose.yml",
    [string]$RedisService = "redis",
    [string]$RedisContainer = "stownest-redis",
    [string]$ApiBaseUrl = "http://localhost:8080/api/v1",
    [string]$Username = "demo",
    [string]$Password = "stownest123",
    [long]$HouseholdId = 1001
)

$ErrorActionPreference = "Stop"

function Wait-RedisPong {
    param([string]$ContainerName, [int]$MaxAttempts = 20)
    for ($i = 0; $i -lt $MaxAttempts; $i++) {
        $pong = docker exec $ContainerName redis-cli ping 2>$null
        if ($LASTEXITCODE -eq 0 -and ($pong -match "PONG")) {
            return
        }
        Start-Sleep -Seconds 1
    }
    throw "Redis container '$ContainerName' failed to respond with PONG"
}

Write-Host "[DR-REDIS] ==> 1. Authenticate and warm role cache" -ForegroundColor Cyan
$loginBody = @{ username = $Username; password = $Password; deviceType = "WEB" } | ConvertTo-Json
$loginResp = Invoke-RestMethod -Method Post -Uri "$ApiBaseUrl/auth/login" -ContentType "application/json" -Body $loginBody
if ($loginResp.code -ne "OK" -or -not $loginResp.data.token) {
    throw "Login failed during Redis DR test"
}

$token = $loginResp.data.token
$userId = $loginResp.data.userId
$headers = @{
    "Authorization"  = "Bearer $token"
    "X-Household-Id" = "$HouseholdId"
}

$snapBefore = Invoke-RestMethod -Method Get -Uri "$ApiBaseUrl/households/$HouseholdId/snapshot" -Headers $headers
if ($snapBefore.code -ne "OK") {
    throw "Initial snapshot call failed"
}

$roleKey = "stownest:hm:role:${HouseholdId}:${userId}"
$cachedRole = docker exec $RedisContainer redis-cli GET $roleKey
Write-Host "[DR-REDIS] Cached role key '$roleKey' = $cachedRole"

$persistenceCfg = docker exec $RedisContainer redis-cli CONFIG GET appendonly save
Write-Host "[DR-REDIS] Persistence config: $($persistenceCfg -join ' ')"

Write-Host "[DR-REDIS] ==> 2. Graceful restart of Redis container ($RedisService)" -ForegroundColor Cyan
docker compose -f $ComposeFile restart $RedisService
if ($LASTEXITCODE -ne 0) { throw "docker compose restart $RedisService failed" }
Wait-RedisPong -ContainerName $RedisContainer

$meAfterRestart = Invoke-RestMethod -Method Get -Uri "$ApiBaseUrl/auth/me" -Headers $headers
if ($meAfterRestart.code -ne "OK") {
    throw "Sa-Token session lost after Redis graceful restart"
}
Write-Host "[DR-REDIS] Session survived graceful restart (user=$($meAfterRestart.data.username))."

Write-Host "[DR-REDIS] ==> 3. Hard SIGKILL of Redis container + recovery + PG cache self-heal" -ForegroundColor Cyan
docker kill -s SIGKILL $RedisContainer | Out-Null
Start-Sleep -Seconds 2
docker compose -f $ComposeFile start $RedisService
if ($LASTEXITCODE -ne 0) { throw "docker compose start $RedisService failed" }
Wait-RedisPong -ContainerName $RedisContainer

# Evict role cache key to confirm automatic PG reload self-healing on cache miss
docker exec $RedisContainer redis-cli DEL $roleKey | Out-Null
$snapAfterKill = Invoke-RestMethod -Method Get -Uri "$ApiBaseUrl/households/$HouseholdId/snapshot" -Headers $headers
if ($snapAfterKill.code -ne "OK") {
    throw "Snapshot call failed after Redis recovery"
}

$rebuiltRole = docker exec $RedisContainer redis-cli GET $roleKey
if (-not $rebuiltRole) {
    throw "Role cache key '$roleKey' was not rebuilt from PG after recovery"
}

Write-Host "[DR-REDIS] PASS: Redis persistence & role-cache self-heal verified (rebuilt=$rebuiltRole)." -ForegroundColor Green
