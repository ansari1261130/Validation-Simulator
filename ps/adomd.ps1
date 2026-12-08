function Open-TokenConnection([string]$server, [string]$catalog, [string]$token, [string]$expires) {
  if (-not $token.Trim()) { throw 'An access token is required for cloud XMLA.' }
  $exp = [DateTimeOffset]::UtcNow.AddMinutes(50)
  if ($expires) { $exp = [DateTimeOffset]::Parse($expires) }
  if ($exp -le [DateTimeOffset]::UtcNow) { throw 'The XMLA access token has expired. Sign in again or replace the advanced access token.' }
  $builder = New-Object System.Data.Common.DbConnectionStringBuilder
  $builder['Data Source'] = $server.Trim()
  if ($catalog) { $builder['Initial Catalog'] = $catalog.Trim() }
  $builder['Connect Timeout'] = 60
  $connection = New-Object Microsoft.AnalysisServices.AdomdClient.AdomdConnection($builder.ConnectionString)
  try {
    $connection.AccessToken = New-Object Microsoft.AnalysisServices.AccessToken($token.Trim(), $exp, $null)
    $connection.Open()
    return $connection
  } catch {
    $connection.Dispose()
    throw
  }
}
