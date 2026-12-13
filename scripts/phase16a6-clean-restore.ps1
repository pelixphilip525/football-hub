$ErrorActionPreference = "Stop"
$approved = "football_hub_postrepair_20261212"
if ($args[0] -ne $approved) {
  Write-Output "approval-required database=$approved"
  exit 2
}
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
New-Item -ItemType Directory -Force -Path (Join-Path $root ".restore") | Out-Null
$status = Join-Path $root ".restore\phase16a6-status.txt"
Set-Content -LiteralPath $status -Value "checking-dump" -Encoding ascii
& npx tsx scripts/phase16a6-download-backup.ts
if ($LASTEXITCODE -ne 0) {
  Set-Content -LiteralPath $status -Value "failed-checksum" -Encoding ascii
  exit 1
}
$dump = Join-Path $root ".restore\phase16a6-post-repair.dump"
$dumpHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $dump).Hash.ToLower()
$dumpLength = (Get-Item -LiteralPath $dump).Length
if ($dumpHash -ne "6a767b85bb75b8a3cf12bc34f529e861b0801e840fd386be242b9823387987d9" -or $dumpLength -ne 8423504) {
  Set-Content -LiteralPath $status -Value "failed-local-checksum" -Encoding ascii
  exit 1
}
Set-Content -LiteralPath $status -Value "waiting-for-password" -Encoding ascii
$secure = Read-Host -AsSecureString "Local postgres password"
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr); $secure.Dispose() }
try {
  $ErrorActionPreference = "Continue"
  $env:PGCONNECT_TIMEOUT = "15"
  $version = "$(& psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "select current_setting('server_version')" 2>$null)".Trim()
  if ($LASTEXITCODE -ne 0 -or -not $version.StartsWith("18")) {
    Set-Content -LiteralPath $status -Value "failed-auth-or-version" -Encoding ascii
    exit 1
  }
  $addr = "$(& psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "select coalesce(inet_server_addr()::text, 'local')" 2>$null)".Trim()
  if ($addr -notlike "127.0.0.1*") {
    Set-Content -LiteralPath $status -Value "refused-nonlocal-host" -Encoding ascii
    exit 1
  }
  $exists = "$(& psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "select 1 from pg_database where datname = '$approved'" 2>$null)".Trim()
  if ($exists -eq "1") {
    Set-Content -LiteralPath $status -Value "stopped-database-exists" -Encoding ascii
    exit 2
  }
  foreach ($kept in @("football_hub_restore_20261211", "football_hub_restore_20261212", "football_hub_postmigration_20261212", "football_hub_postimport_20261212")) {
    $present = "$(& psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "select 1 from pg_database where datname = '$kept'" 2>$null)".Trim()
    if ($present -ne "1") {
      Set-Content -LiteralPath $status -Value "stopped-prior-restore-missing $kept" -Encoding ascii
      exit 2
    }
  }
  Set-Content -LiteralPath $status -Value "transforming version=$version addr=$addr" -Encoding ascii
  & pg_restore --no-owner --no-acl --file=".restore\phase16a6-plain.sql" ".restore\phase16a6-post-repair.dump" 2> ".restore\phase16a6-pg-restore-plain.err"
  if ($LASTEXITCODE -ne 0) {
    Set-Content -LiteralPath $status -Value "failed-plain-export exit=$LASTEXITCODE" -Encoding ascii
    exit $LASTEXITCODE
  }
  $pattern = '^ALTER TABLE ONLY \S+ ALTER COLUMN \S+ SET \(pg_attver=\d+\);$'
  $utf8 = New-Object System.Text.UTF8Encoding $false
  $reader = [System.IO.File]::OpenText((Join-Path $root ".restore\phase16a6-plain.sql"))
  $writer = New-Object System.IO.StreamWriter((Join-Path $root ".restore\phase16a6-clean.sql"), $false, $utf8)
  $removed = 0
  while ($null -ne ($line = $reader.ReadLine())) {
    if ($line.Trim() -match $pattern) { $removed++; continue }
    $writer.WriteLine($line)
  }
  $reader.Close(); $writer.Close()
  $remaining = @(Select-String -LiteralPath ".restore\phase16a6-clean.sql" -Pattern "pg_attver" -SimpleMatch)
  if ($remaining.Count -ne 0) {
    Set-Content -LiteralPath $status -Value "stopped-pg-attver-remains" -Encoding ascii
    exit 1
  }
  $transformed = Get-FileHash -Algorithm SHA256 -LiteralPath ".restore\phase16a6-clean.sql"
  $transformedSha = $transformed.Hash.ToLower()
  $transformedBytes = (Get-Item -LiteralPath ".restore\phase16a6-clean.sql").Length
  & psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -c "create database $approved" 2> ".restore\phase16a6-create-db.err"
  if ($LASTEXITCODE -ne 0) {
    Set-Content -LiteralPath $status -Value "failed-create" -Encoding ascii
    exit 1
  }
  & psql -w -h 127.0.0.1 -p 5432 -U postgres -d $approved -v ON_ERROR_STOP=1 -f ".restore\phase16a6-clean.sql" 1> ".restore\phase16a6-clean-out.txt" 2> ".restore\phase16a6-clean-err.txt"
  if ($LASTEXITCODE -ne 0) {
    Set-Content -LiteralPath $status -Value "failed-clean-restore exit=$LASTEXITCODE" -Encoding ascii
    exit $LASTEXITCODE
  }
  & psql -w -h 127.0.0.1 -p 5432 -U postgres -d $approved -v ON_ERROR_STOP=1 -t -A -f "scripts\phase16a5-verify.sql" -o ".restore\phase16a6-verify-out.json"
  if ($LASTEXITCODE -ne 0) {
    Set-Content -LiteralPath $status -Value "failed-verify" -Encoding ascii
    exit $LASTEXITCODE
  }
  & npx tsx scripts/phase16a6-record-restore.ts $removed $transformedSha $transformedBytes 0
  if ($LASTEXITCODE -ne 0) {
    Set-Content -LiteralPath $status -Value "failed-record" -Encoding ascii
    exit $LASTEXITCODE
  }
  Set-Content -LiteralPath $status -Value "clean-restored database=$approved version=$version addr=$addr" -Encoding ascii
} catch {
  Set-Content -LiteralPath $status -Value "failed-restore-script" -Encoding ascii
  exit 1
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
