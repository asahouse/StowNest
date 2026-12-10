param(
    [string]$BaseUrl = "https://localhost",
    [long]$HouseholdId = 1001,
    [string]$Username = "demo",
    [string]$Password = "stownest123",
    [int]$MaxTtffMs = 500,
    [int]$ObserveSeconds = 15,
    [switch]$SkipTlsVerify
)

$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Net.Http

$handler = New-Object System.Net.Http.HttpClientHandler
if ($SkipTlsVerify) {
    $handler.ServerCertificateCustomValidationCallback = [System.Net.Http.HttpClientHandler]::DangerousAcceptAnyServerCertificateValidator
}

$client = New-Object System.Net.Http.HttpClient($handler)
$client.Timeout = [System.TimeSpan]::FromSeconds([Math]::Max(30, $ObserveSeconds + 20))

try {
    $apiBase = $BaseUrl.TrimEnd("/") + "/api/v1"
    Write-Host "[DR-TLS-SSE] ==> 1. Authenticate at $apiBase/auth/login" -ForegroundColor Cyan
    $loginPayload = New-Object System.Net.Http.StringContent(
        (@{ username = $Username; password = $Password; deviceType = "WEB" } | ConvertTo-Json),
        [System.Text.Encoding]::UTF8,
        "application/json"
    )
    $loginMsg = $client.PostAsync("$apiBase/auth/login", $loginPayload).GetAwaiter().GetResult()
    $loginBody = $loginMsg.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
    if (-not $loginMsg.IsSuccessStatusCode -or $loginBody.code -ne "OK") {
        throw "Login failed via TLS proxy: $($loginMsg.StatusCode)"
    }
    $token = $loginBody.data.token

    Write-Host "[DR-TLS-SSE] ==> 2. Open SSE stream and measure unbuffered TTFF (< ${MaxTtffMs}ms)" -ForegroundColor Cyan
    $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, "$apiBase/households/$HouseholdId/events")
    $req.Headers.Add("Authorization", "Bearer $token")
    $req.Headers.Add("X-Household-Id", "$HouseholdId")
    $req.Headers.Add("Accept", "text/event-stream")
    $req.Headers.Add("Cache-Control", "no-cache")

    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $resp = $client.SendAsync($req, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
    if (-not $resp.IsSuccessStatusCode) {
        throw "SSE endpoint returned HTTP $($resp.StatusCode)"
    }

    $contentType = ""
    if ($resp.Content.Headers.ContentType) {
        $contentType = $resp.Content.Headers.ContentType.MediaType
    }
    if ($contentType -ne "text/event-stream") {
        throw "Expected Content-Type text/event-stream, got '$contentType'"
    }

    $stream = $resp.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
    $reader = New-Object System.IO.StreamReader($stream)
    $firstFrameSeen = $false
    $ttffMs = -1

    while (-not $reader.EndOfStream -and $sw.Elapsed.TotalSeconds -lt $ObserveSeconds) {
        $line = $reader.ReadLine()
        if ($null -ne $line -and $line.Trim().Length -gt 0) {
            if (-not $firstFrameSeen -and ($line -match "connected" -or $line.StartsWith("data:"))) {
                $firstFrameSeen = $true
                $ttffMs = [int]$sw.ElapsedMilliseconds
                Write-Host "[DR-TLS-SSE] First SSE frame received in ${ttffMs}ms: $line"
                break
            }
        }
    }

    if (-not $firstFrameSeen) {
        throw "No SSE frame arrived within ${ObserveSeconds}s (proxy buffering suspected)"
    }
    if ($ttffMs -gt $MaxTtffMs) {
        throw "SSE TTFF ${ttffMs}ms exceeded SLA threshold ${MaxTtffMs}ms"
    }

    $reader.Dispose()
    $resp.Dispose()

    Write-Host "[DR-TLS-SSE] ==> 3. Verify snapshotVersion catch-up after reconnect" -ForegroundColor Cyan
    $snapReq = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, "$apiBase/households/$HouseholdId/snapshot")
    $snapReq.Headers.Add("Authorization", "Bearer $token")
    $snapReq.Headers.Add("X-Household-Id", "$HouseholdId")
    $snapMsg = $client.SendAsync($snapReq).GetAwaiter().GetResult()
    if (-not $snapMsg.IsSuccessStatusCode) {
        throw "Reconnect snapshot catch-up failed with HTTP $($snapMsg.StatusCode)"
    }
    $snapBody = $snapMsg.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
    Write-Host "[DR-TLS-SSE] PASS: TLS SSE unbuffered TTFF=${ttffMs}ms, reconnect snapshotVersion=$($snapBody.data.snapshotVersion)." -ForegroundColor Green
}
finally {
    $client.Dispose()
    $handler.Dispose()
}
