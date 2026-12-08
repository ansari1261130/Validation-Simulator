#requires -Version 5.1
# Persistent Analysis Services worker. Reads one base64(JSON) request per line on stdin and
# writes one JSON response per line on stdout. READ-ONLY: only DAX EVALUATE / DMV SELECT is sent.
$ErrorActionPreference = 'Stop'
$utf8   = New-Object System.Text.UTF8Encoding($false)
$stdin  = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$stdout = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$stdout.AutoFlush = $true
$stdout.NewLine = "`n"

$modBase = $env:AS_MODULE_BASE
if (-not $modBase) {
  $m = Get-Module -ListAvailable SqlServer | Sort-Object Version -Descending | Select-Object -First 1
  if (-not $m) { throw 'SqlServer PowerShell module not found. Install it with: Install-Module SqlServer -Scope CurrentUser' }
  $modBase = $m.ModuleBase
}
Add-Type -Path (Join-Path $modBase 'Microsoft.AnalysisServices.Core.dll')
Add-Type -Path (Join-Path $modBase 'Microsoft.AnalysisServices.dll')
Add-Type -AssemblyName System.Web.Extensions
$json = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$json.MaxJsonLength = [int]::MaxValue
$json.RecursionLimit = 64
. (Join-Path $PSScriptRoot 'xmla.ps1')
. (Join-Path $PSScriptRoot 'json.ps1')
. (Join-Path $PSScriptRoot 'adomd.ps1')

$connections = @{}
$script:sqlModuleLoaded = $false
$script:adomdLoaded = $false

function Ensure-SqlServerModule {
  if (-not $script:sqlModuleLoaded) {
    Import-Module SqlServer -ErrorAction Stop
    $script:sqlModuleLoaded = $true
  }
}

function Close-Server([string]$key) {
  if ($connections.ContainsKey($key)) {
    $connections[$key].srv.Dispose()
    $connections.Remove($key)
  }
}

function Get-Server([string]$server, [string]$catalog, [string]$token, [string]$expires) {
  $key = "$server|$catalog"
  $entry = $connections[$key]
  if ($entry -and $entry.token -eq $token -and $entry.srv.State -eq 'Open') { return $entry.srv }
  Close-Server $key
  $srv = Open-TokenConnection $server $catalog $token $expires
  $connections[$key] = @{ srv = $srv; token = $token }
  return $srv
}

function Read-RowsAdomd($srv, [string]$command, [int]$maxRows) {
  $cmd = $srv.CreateCommand()
  $cmd.CommandText = $command
  $cmd.CommandTimeout = 300
  $rdr = $null
  $cols = New-Object System.Collections.ArrayList
  $rows = New-Object System.Collections.ArrayList
  $truncated = $false
  try {
    $rdr = $cmd.ExecuteReader()
    $n = $rdr.FieldCount
    for ($i = 0; $i -lt $n; $i++) { [void]$cols.Add(@{ name = $rdr.GetName($i); type = $rdr.GetFieldType($i).Name }) }
    while ($rdr.Read()) {
      if ($rows.Count -ge $maxRows) { $truncated = $true; break }
      $row = New-Object object[] $n
      for ($i = 0; $i -lt $n; $i++) {
        $v = $rdr.GetValue($i)
        if ($v -is [System.DBNull]) { $v = $null }
        elseif ($v -is [DateTime]) { $v = $v.ToString('yyyy-MM-ddTHH:mm:ss') }
        elseif ($v -is [double] -or $v -is [single]) { if ([double]::IsNaN($v) -or [double]::IsInfinity($v)) { $v = $null } }
        $row[$i] = $v
      }
      [void]$rows.Add($row)
    }
  } finally { if ($rdr) { $rdr.Dispose() }; $cmd.Dispose() }
  return @{ columns = $cols; rows = $rows; truncated = $truncated }
}

function Read-RowsCmd([string]$server, [string]$catalog, [string]$command, [int]$maxRows) {
  Ensure-SqlServerModule
  $p = @{ Server = $server; Query = $command; QueryTimeout = 600; ErrorAction = 'Stop' }
  if ($catalog) { $p['Database'] = $catalog }
  $raw = Invoke-ASCmd @p
  $xml = ([string[]]@($raw) -join "`n")
  if (-not $xml.Trim()) { throw 'the server returned an empty response' }
  return ConvertFrom-XmlaRowset $xml $maxRows
}

# Token-based queries use ADOMD's explicit bearer-token connection.
function Query-Rows($c, [string]$command, [int]$maxRows) {
  if ($c.token) {
    if (-not $script:adomdLoaded) {
      Add-Type -Path (Join-Path $modBase 'Microsoft.AnalysisServices.AdomdClient.dll')
      $script:adomdLoaded = $true
    }
    $srv = Get-Server $c.server $c.catalog $c.token $c.expires
    $res = Read-RowsAdomd $srv $command $maxRows
    if ($res.truncated) { Close-Server "$($c.server)|$($c.catalog)" }
    return $res
  }
  return Read-RowsCmd $c.server $c.catalog $command $maxRows
}

function Unbracket([string]$s) { return ($s -replace '^\[', '' -replace '\]$', '' -replace '\]\]', ']') }

function Get-Schema($c) {
  $cubes = Query-Rows $c 'SELECT [CUBE_NAME] FROM $SYSTEM.MDSCHEMA_CUBES' 1000
  $names = @($cubes.rows | ForEach-Object { [string]$_[0] })
  $cube = 'Model'
  if ($names -notcontains 'Model' -and $names.Count -gt 0) { $cube = $names[0] }
  $cq = $cube.Replace("'", "''")

  $h = Query-Rows $c ('SELECT [DIMENSION_UNIQUE_NAME],[HIERARCHY_NAME],[HIERARCHY_ORIGIN],[HIERARCHY_IS_VISIBLE],[DIMENSION_IS_VISIBLE] FROM $SYSTEM.MDSCHEMA_HIERARCHIES WHERE [CUBE_NAME] = ''' + $cq + '''') 200000
  $attr = @($h.rows | Where-Object { $_[2] -eq 2 })
  if ($attr.Count -eq 0) { $attr = @($h.rows) }
  $tables = @{}
  foreach ($r in $attr) {
    if ($r[3] -eq $false -or $r[4] -eq $false) { continue }
    $t = Unbracket ([string]$r[0])
    if ($t -eq 'Measures') { continue }
    $colName = [string]$r[1]
    if ($colName -like 'RowNumber*') { continue }
    if (-not $tables.ContainsKey($t)) { $tables[$t] = New-Object System.Collections.ArrayList }
    [void]$tables[$t].Add($colName)
  }
  $tl = New-Object System.Collections.ArrayList
  foreach ($k in ($tables.Keys | Sort-Object)) { [void]$tl.Add(@{ name = $k; columns = @($tables[$k] | Sort-Object -Unique) }) }

  $mq = Query-Rows $c ('SELECT [MEASURE_NAME],[MEASUREGROUP_NAME],[MEASURE_DISPLAY_FOLDER],[MEASURE_IS_VISIBLE] FROM $SYSTEM.MDSCHEMA_MEASURES WHERE [CUBE_NAME] = ''' + $cq + '''') 100000
  $ml = New-Object System.Collections.ArrayList
  foreach ($r in $mq.rows) {
    if ($r[3] -eq $false) { continue }
    [void]$ml.Add(@{ name = [string]$r[0]; table = [string]$r[1]; folder = [string]$r[2] })
  }
  return @{ cube = $cube; tables = $tl; measures = $ml }
}

while ($true) {
  $line = $stdin.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = $null
  try {
    $req = $json.DeserializeObject($utf8.GetString([Convert]::FromBase64String($line)))
    $id = $req['id']
    $server = [string]$req['server']; $catalog = [string]$req['catalog']
    $token = [string]$req['token']; $expires = [string]$req['expires']
    $ctx = @{ server = $server; catalog = $catalog; token = $token; expires = $expires }
    switch ([string]$req['action']) {
      'ping' { $data = @{ pong = $true; amo = [Microsoft.AnalysisServices.Server].Assembly.GetName().Version.ToString() } }
      'catalogs' {
        $c0 = @{ server = $server; catalog = ''; token = $token; expires = $expires }
        $r = Query-Rows $c0 'SELECT [CATALOG_NAME] FROM $SYSTEM.DBSCHEMA_CATALOGS' 5000
        $list = @($r.rows | ForEach-Object { [string]$_[0] })
        $data = @{ catalogs = @($list | Sort-Object) }
      }
      'schema' { $data = Get-Schema $ctx }
      'query' {
        $max = 50000; if ($req['maxRows']) { $max = [int]$req['maxRows'] }
        $data = Query-Rows $ctx ([string]$req['query']) $max
      }
      'disconnect' { Close-Server "$server|$catalog"; $data = @{ closed = $true } }
      default { throw "Unknown action '$($req['action'])'" }
    }
    $resp = @{ id = $id; ok = $true; data = $data }
  } catch {
    $msg = $_.Exception.GetBaseException().Message
    $resp = @{ id = $id; ok = $false; error = $msg }
  }
  $stdout.WriteLine((ConvertTo-JsonText $resp))
}
foreach ($k in @($connections.Keys)) { Close-Server $k }
