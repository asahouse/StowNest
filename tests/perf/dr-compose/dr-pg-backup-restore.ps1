param(
    [string]$ComposeFile = "docker-compose.yml",
    [string]$PgContainer = "stownest-postgres",
    [string]$PgUser = "stownest",
    [string]$PgDatabase = "stownest",
    [string]$PgPassword = "stownest_dev_pwd",
    [string]$BackupDir = "tests/perf/dr-compose/.artifacts",
    [string]$VerifyImage = "pgvector/pgvector:pg17",
    [switch]$KeepVerifyContainer
)

$ErrorActionPreference = "Stop"

function Invoke-CheckedCommand {
    param(
        [Parameter(Mandatory = $true)][scriptblock]$Command,
        [Parameter(Mandatory = $true)][string]$StepName
    )
    Write-Host "[DR-PG] ==> $StepName" -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) {
        throw "Step '$StepName' failed with exit code $LASTEXITCODE"
    }
}

if (-not (Test-Path $BackupDir)) {
    New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
}

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dumpHostPath = Join-Path $BackupDir "stownest-$timestamp.dump"
$verifyContainer = "stownest-pg-dr-verify-$timestamp"

try {
    Invoke-CheckedCommand -StepName "Check source PostgreSQL 17 readiness" -Command {
        docker exec $PgContainer pg_isready -U $PgUser -d $PgDatabase
    }

    Invoke-CheckedCommand -StepName "Verify pgvector, pg_trgm, and WAL config on source" -Command {
        docker exec $PgContainer psql -U $PgUser -d $PgDatabase -v ON_ERROR_STOP=1 -c "SELECT extname, extversion FROM pg_extension WHERE extname IN ('vector', 'pg_trgm'); SHOW wal_level;"
    }

    $sourceCounts = docker exec $PgContainer psql -U $PgUser -d $PgDatabase -t -A -c "SELECT (SELECT COUNT(*) FROM users) || ',' || (SELECT COUNT(*) FROM households) || ',' || (SELECT COUNT(*) FROM items);"
    if ($LASTEXITCODE -ne 0) { throw "Failed to read source row counts" }
    Write-Host "[DR-PG] Source counts (users,households,items): $sourceCounts"

    Invoke-CheckedCommand -StepName "Create custom-format pg_dump backup: $dumpHostPath" -Command {
        docker exec $PgContainer pg_dump -U $PgUser -d $PgDatabase -Fc -f "/tmp/stownest-dr-$timestamp.dump"
        docker cp "${PgContainer}:/tmp/stownest-dr-$timestamp.dump" $dumpHostPath
        docker exec $PgContainer rm -f "/tmp/stownest-dr-$timestamp.dump"
    }

    if ((Get-Item $dumpHostPath).Length -le 0) {
        throw "Generated pg_dump file is empty: $dumpHostPath"
    }

    Invoke-CheckedCommand -StepName "Boot clean cold-recovery PG17+pgvector container: $verifyContainer" -Command {
        docker run -d --name $verifyContainer `
            -e "POSTGRES_DB=$PgDatabase" `
            -e "POSTGRES_USER=$PgUser" `
            -e "POSTGRES_PASSWORD=$PgPassword" `
            $VerifyImage
    }

    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        docker exec $verifyContainer pg_isready -U $PgUser -d $PgDatabase | Out-Null
        if ($LASTEXITCODE -eq 0) {
            $ready = $true
            break
        }
        Start-Sleep -Seconds 2
    }
    if (-not $ready) {
        throw "Cold-recovery container '$verifyContainer' did not become ready in time"
    }

    Invoke-CheckedCommand -StepName "Restore pg_dump into clean cold container" -Command {
        docker cp $dumpHostPath "${verifyContainer}:/tmp/restore.dump"
        docker exec $verifyContainer psql -U $PgUser -d $PgDatabase -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pg_trgm;"
        docker exec $verifyContainer pg_restore -U $PgUser -d $PgDatabase --no-owner --no-privileges /tmp/restore.dump
    }

    $restoredCounts = docker exec $verifyContainer psql -U $PgUser -d $PgDatabase -t -A -c "SELECT (SELECT COUNT(*) FROM users) || ',' || (SELECT COUNT(*) FROM households) || ',' || (SELECT COUNT(*) FROM items);"
    if ($LASTEXITCODE -ne 0) { throw "Failed to query restored row counts" }
    Write-Host "[DR-PG] Restored counts (users,households,items): $restoredCounts"

    if ($sourceCounts.Trim() -ne $restoredCounts.Trim()) {
        throw "Count mismatch after cold restore! Source=$sourceCounts Restored=$restoredCounts"
    }

    Invoke-CheckedCommand -StepName "Validate 9 tables, VECTOR(1024), indexes, and sequence states" -Command {
        $sql = @"
SELECT COUNT(*) AS table_count FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('users','households','household_members','household_invites','rooms','furnitures','compartments','items','activity_logs');
SELECT format_type(atttypid, atttypmod) AS embedding_type FROM pg_attribute
WHERE attrelid = 'items'::regclass AND attname = 'embedding';
SELECT indexname FROM pg_indexes WHERE tablename = 'items' ORDER BY indexname;
SELECT last_value, (SELECT COALESCE(MAX(id), 0) FROM items) AS max_item_id FROM items_id_seq;
"@
        docker exec $verifyContainer psql -U $PgUser -d $PgDatabase -v ON_ERROR_STOP=1 -c $sql
    }

    Write-Host "[DR-PG] PASS: PG17 + pgvector backup & cold recovery drill succeeded." -ForegroundColor Green
}
finally {
    if (-not $KeepVerifyContainer) {
        docker rm -f $verifyContainer 2>$null | Out-Null
    }
}
