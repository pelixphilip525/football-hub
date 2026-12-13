$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$status = Join-Path $root ".restore\status.txt"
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
  $version = "$(& psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "select current_setting('server_version')" 2>$null)".Trim()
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
  if ($exists -ne "1") {
    Set-Content -LiteralPath $status -Value "creating-database version=$version addr=$addr" -Encoding ascii
    & psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -c "create database football_hub_restore_20261211" 2>$null
    if ($LASTEXITCODE -ne 0) {
      Set-Content -LiteralPath $status -Value "failed-create" -Encoding ascii
      exit 1
    }
  }
  Set-Content -LiteralPath $status -Value "applying-filtered-sql version=$version addr=$addr" -Encoding ascii
  & psql -w -h 127.0.0.1 -p 5432 -U postgres -d football_hub_restore_20261211 -v ON_ERROR_STOP=0 -f ".restore\restore-local.sql" 1> ".restore\apply-out.txt" 2> ".restore\apply-err.txt"
  & psql -w -h 127.0.0.1 -p 5432 -U postgres -d football_hub_restore_20261211 -v ON_ERROR_STOP=1 -f ".restore\verify.sql" -o ".restore\verify.txt"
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
