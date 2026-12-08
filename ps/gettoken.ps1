#requires -Version 5.1
# Acquires an Entra access token for the requested resource and prints it as one JSON line.
# Order: Az.Accounts (interactive sign-in if no cached context) -> Azure CLI.
param([Parameter(Mandatory)][string]$Resource, [switch]$NoPrompt)
$ErrorActionPreference = 'Stop'
$WarningPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'

function Emit($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)) }

$errors = @()
try {
  Import-Module Az.Accounts -ErrorAction Stop
  # The subscription picker needs a console; switch it off for this process only (no saved settings change).
  try { Update-AzConfig -LoginExperienceV2 Off -Scope Process -ErrorAction Stop | Out-Null } catch {}
  $ctx = Get-AzContext -ErrorAction SilentlyContinue
  if (-not $ctx -or -not $ctx.Account) {
    if ($NoPrompt) { throw 'No cached Az sign-in.' }
    Connect-AzAccount -SkipContextPopulation -ErrorAction Stop | Out-Null
  }
  $t = Get-AzAccessToken -ResourceUrl $Resource -ErrorAction Stop
  $tok = $t.Token
  if ($tok -is [System.Security.SecureString]) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($tok)
    try { $tok = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  }
  Emit @{ ok = $true; token = $tok; expiresOn = $t.ExpiresOn.ToUniversalTime().ToString('o'); account = $t.UserId; source = 'Az.Accounts' }
  exit 0
} catch { $errors += "Az.Accounts: $($_.Exception.Message)" }

try {
  $raw = & az account get-access-token --resource $Resource --output json 2>&1
  $j = ($raw -join "`n") | ConvertFrom-Json
  if ($j.accessToken) {
    $exp = [DateTime]::Parse($j.expiresOn).ToUniversalTime().ToString('o')
    Emit @{ ok = $true; token = $j.accessToken; expiresOn = $exp; account = $null; source = 'az cli' }
    exit 0
  }
} catch { $errors += "az cli: $($_.Exception.Message)" }

Emit @{ ok = $false; error = ($errors -join ' || ') }
exit 1
