$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$status = Join-Path $root ".restore\status.txt"
$log = Join-Path $root ".restore\pg_restore.log"
$verify = Join-Path $root ".restore\verify.txt"
Set-Content -LiteralPath $status -Value "waiting-for-password" -Encoding ascii

$secure = Read-Host -AsSecureString "Local postgres password"
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  $secure.Dispose()
}

function Clear-Password {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

try {
  $ErrorActionPreference = "Continue"
  $env:PGCONNECT_TIMEOUT = "15"
  Set-Content -LiteralPath $status -Value "checking-server" -Encoding ascii
  $rawVersion = & psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "select current_setting('server_version')" 2>$null
  $version = "$rawVersion".Trim()
  if ($LASTEXITCODE -ne 0 -or -not $version.StartsWith("18")) {
    Set-Content -LiteralPath $status -Value "failed-auth-or-version" -Encoding ascii
    exit 1
  }
  $addr = "$(& psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "select coalesce(inet_server_addr()::text, 'local')" 2>$null)".Trim()
  if ($addr -match "neon") {
    Set-Content -LiteralPath $status -Value "refused-nonlocal-host" -Encoding ascii
    exit 1
  }
  $exists = "$(& psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "select 1 from pg_database where datname = 'football_hub_restore_20261211'" 2>$null)".Trim()
  if ($exists -eq "1") {
    Set-Content -LiteralPath $status -Value "stopped-database-exists" -Encoding ascii
    exit 2
  }
  Set-Content -LiteralPath $status -Value "creating-database version=$version addr=$addr" -Encoding ascii
  & psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -c "create database football_hub_restore_20261211"
  if ($LASTEXITCODE -ne 0) {
    Set-Content -LiteralPath $status -Value "failed-create" -Encoding ascii
    exit 1
  }
  Set-Content -LiteralPath $status -Value "restoring" -Encoding ascii
  & pg_restore --no-password --no-owner --no-acl --exit-on-error -h 127.0.0.1 -p 5432 -U postgres -d football_hub_restore_20261211 ".restore\current-season-pl-20261211.dump" 2> $log
  if ($LASTEXITCODE -ne 0) {
    Set-Content -LiteralPath $status -Value "failed-restore exit=$LASTEXITCODE" -Encoding ascii
    exit $LASTEXITCODE
  }
  & psql -w -h 127.0.0.1 -p 5432 -U postgres -d football_hub_restore_20261211 -v ON_ERROR_STOP=1 -f ".restore\verify.sql" -o $verify
  if ($LASTEXITCODE -ne 0) {
    Set-Content -LiteralPath $status -Value "failed-verify exit=$LASTEXITCODE" -Encoding ascii
    exit $LASTEXITCODE
  }
  Set-Content -LiteralPath $status -Value "restored version=$version addr=$addr" -Encoding ascii
} catch {
  Set-Content -LiteralPath $status -Value "failed-restore-script" -Encoding ascii
  exit 1
} finally {
  Clear-Password
}
Write-Output "Local restore finished. You can close this window."
