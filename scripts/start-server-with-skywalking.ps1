$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$agentJar = Join-Path $root '.monitoring\skywalking-agent\skywalking-agent.jar'
$appJar = Join-Path $root 'apps\server\stownest-api\target\stownest-api-0.1.0-SNAPSHOT.jar'

if (-not (Test-Path $agentJar)) {
    throw "SkyWalking agent not found at $agentJar. Run docker compose / extract step first."
}
if (-not (Test-Path $appJar)) {
    throw "Backend jar not found at $appJar. Run mvn package in apps/server first."
}

Set-Location $root
& java `
    "-javaagent:$agentJar" `
    "-Dskywalking.agent.service_name=stownest-api" `
    "-Dskywalking.collector.backend_service=127.0.0.1:11800" `
    "-Dskywalking.logging.level=INFO" `
    -jar $appJar
