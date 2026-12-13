$ErrorActionPreference = "Stop"
$approved = "football_hub_restore_20261212"
if ($args[0] -ne $approved) {
  Write-Output "approval-required database=$approved"
  exit 2
}
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
if ($approved -eq "football_hub_restore_20261211") { exit 2 }
$status = Join-Path $root ".restore\status.txt"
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
  $exists = "$(& psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "select 1 from pg_database where datname = '$approved'" 2>$null)".Trim()
  if ($exists -eq "1") {
    Set-Content -LiteralPath $status -Value "stopped-database-exists" -Encoding ascii
    exit 2
  }
  $kept = "$(& psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "select 1 from pg_database where datname = 'football_hub_restore_20261211'" 2>$null)".Trim()
  if ($kept -ne "1") {
    Set-Content -LiteralPath $status -Value "stopped-prior-restore-missing" -Encoding ascii
    exit 2
  }
  & psql -w -h 127.0.0.1 -p 5432 -U postgres -d postgres -c "create database $approved" 2>$null
  if ($LASTEXITCODE -ne 0) {
    Set-Content -LiteralPath $status -Value "failed-create" -Encoding ascii
    exit 1
  }
  $pattern = '^ALTER TABLE ONLY \S+ ALTER COLUMN \S+ SET \(pg_attver=\d+\);$'
  $utf8 = New-Object System.Text.UTF8Encoding $false
  $reader = [System.IO.File]::OpenText((Join-Path $root ".restore\restore.sql"))
  $writer = New-Object System.IO.StreamWriter((Join-Path $root ".restore\restore-clean.sql"), $false, $utf8)
  while ($null -ne ($line = $reader.ReadLine())) {
    if ($line.Trim() -match $pattern) { continue }
    $writer.WriteLine($line)
  }
  $reader.Close(); $writer.Close()
  & psql -w -h 127.0.0.1 -p 5432 -U postgres -d $approved -v ON_ERROR_STOP=1 -f ".restore\restore-clean.sql" 1> ".restore\clean-out.txt" 2> ".restore\clean-err.txt"
  if ($LASTEXITCODE -ne 0) {
    Set-Content -LiteralPath $status -Value "failed-clean-restore exit=$LASTEXITCODE" -Encoding ascii
    exit $LASTEXITCODE
  }
  & psql -w -h 127.0.0.1 -p 5432 -U postgres -d $approved -v ON_ERROR_STOP=1 -f ".restore\verify.sql" -o ".restore\clean-verify.txt"
  if ($LASTEXITCODE -ne 0) {
    Set-Content -LiteralPath $status -Value "failed-clean-verify" -Encoding ascii
    exit $LASTEXITCODE
  }
  Set-Content -LiteralPath $status -Value "clean-restored database=$approved version=$version" -Encoding ascii
} catch {
  Set-Content -LiteralPath $status -Value "failed-restore-script" -Encoding ascii
  exit 1
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
