# STAGING ONLY. Gives the analysis connector's database login (mcp_reader) a new random password and writes the
# connector's setting for local development into admin/.env.development.local (git-ignored; `next dev` only,
# which runs on staging):
#   ANALYSIS_DB_URL     the read-only login through Supabase's pooler, transaction mode (port 6543)
# The developer key of step 2 (ANALYSIS_DEV_TOKEN) is gone: since step 3 everyone signs in. An old line with it is
# taken out of the file (nothing reads it).
# Never connects to production: it reads only STAGING_DB_URL from supabase/.env.db. Prints nothing secret.
#
#   powershell -File supabase/staging-mcp-login.ps1
#
# Needs Docker running. Restart `next dev` afterwards (env files are read when it starts).
# On PRODUCTION the owner sets the password by hand (node admin/scripts/analysis-login-password.mjs prints the
# line for the SQL Editor, with the password's fingerprint only) and puts ANALYSIS_DB_URL in Vercel:
# docs/deploy/analysis-connector-go-live.md.
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$envDb = Join-Path $PSScriptRoot '.env.db'
$envDev = Join-Path $root 'admin/.env.development.local'
$image = 'public.ecr.aws/supabase/postgres:17.11.0.011'
$ref = 'ndlqjmcpmkkulpinwbxe'

$m = $null
foreach ($l in Get-Content $envDb) {
  if ($l -match '^STAGING_DB_URL=postgresql://([^:]+):(.*)@([^@:/]+):(\d+)/([^?]+)') { $m = $matches }
}
if (-not $m) { throw 'STAGING_DB_URL is missing in supabase/.env.db' }
if ($m[1] -ne "postgres.$ref") { throw 'STAGING_DB_URL does not point to the staging project through the pooler. Stopping.' }
if (-not (Test-Path $envDev)) { throw 'admin/.env.development.local is missing.' }
$poolerHost = $m[3]
$database = $m[5]
$adminPw = [uri]::EscapeDataString([uri]::UnescapeDataString($m[2]))
$env:STAGING_DB_URL = 'postgresql://' + $m[1] + ':' + $adminPw + '@' + $poolerHost + ':' + $m[4] + '/' + $database

function New-Secret([int]$bytes) {
  $b = New-Object byte[] $bytes
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  return ([Convert]::ToBase64String($b)) -replace '\+', '-' -replace '/', '_' -replace '=', ''
}

# Runs SQL (sent on stdin) with the connection string taken from the named environment variable.
function Invoke-Sql([string]$Sql, [string]$UrlVar) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $out = $Sql | docker run --rm -i -e STAGING_DB_URL -e MCP_DB_URL -e MCP_PW --entrypoint sh $image -c "psql `$$UrlVar -v ON_ERROR_STOP=1 -tA -q -f /dev/stdin" 2>&1
  $code = $LASTEXITCODE; $ErrorActionPreference = $prev
  $lines = $out | ForEach-Object { "$_" -replace 'postgresql://\S+', '<db-url>' }
  if ($code -ne 0) { $lines; throw "psql failed (exit $code)" }
  return $lines
}

# 1. A new password for the login (the value goes to psql through the environment, never on a command line).
$env:MCP_PW = New-Secret 36
$setPassword = @'
\set pw `printenv MCP_PW`
ALTER ROLE mcp_reader WITH LOGIN PASSWORD :'pw';
'@
Invoke-Sql -Sql $setPassword -UrlVar 'STAGING_DB_URL' | Out-Null
'staging: mcp_reader has a new password'

# 2. The connection string of the login: the same pooler, transaction mode.
$mcpUrl = 'postgresql://mcp_reader.' + $ref + ':' + $env:MCP_PW + '@' + $poolerHost + ':6543/' + $database
$env:MCP_DB_URL = $mcpUrl

# 3. Write the setting (other lines are kept as they are; the unused developer key of step 2 is taken out).
$lines = @(Get-Content $envDev | Where-Object { $_ -notmatch '^ANALYSIS_DB_URL=' -and $_ -notmatch '^ANALYSIS_DEV_TOKEN=' })
$lines += 'ANALYSIS_DB_URL=' + $mcpUrl
[IO.File]::WriteAllLines($envDev, $lines, (New-Object Text.UTF8Encoding $false))
'written: ANALYSIS_DB_URL in admin/.env.development.local'

# 4. Try the login (the pooler can need a moment to learn a new password).
$check = "select 'the login works: ' || current_user || ', read only = ' || current_setting('transaction_read_only') || ', staff rows = ' || (select count(*) from analysis.staff);"
$ok = $false
foreach ($try in 1..6) {
  try { Invoke-Sql -Sql $check -UrlVar 'MCP_DB_URL'; $ok = $true; break } catch { Start-Sleep -Seconds 5 }
}
if (-not $ok) { throw 'The login could not connect through the pooler. See the error above.' }
$env:MCP_PW = $null; $env:MCP_DB_URL = $null; $env:STAGING_DB_URL = $null
