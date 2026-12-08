#requires -Version 5.1
# Parses an XMLA rowset response (as returned by Invoke-ASCmd for DAX / DMV queries) into columns + rows.
# The rowset omits null cells, so values are mapped by element name using the embedded XSD column order.

function ConvertTo-ClrTypeName([string]$xsdType) {
  $t = ($xsdType -replace '^.*:', '').ToLowerInvariant()
  if ($t -match 'int|long|short|byte') { return 'Int64' }
  if ($t -in 'double', 'float') { return 'Double' }
  if ($t -eq 'decimal') { return 'Decimal' }
  if ($t -eq 'boolean') { return 'Boolean' }
  if ($t -match 'datetime|date') { return 'DateTime' }
  return 'String'
}

function ConvertFrom-XmlaRowset([string]$xmlText, [int]$maxRows) {
  $doc = New-Object System.Xml.XmlDocument
  $doc.LoadXml($xmlText)

  $errors = @($doc.SelectNodes("//*[local-name()='Error']") | ForEach-Object { $_.GetAttribute('Description') } | Where-Object { $_ })
  if ($errors.Count -gt 0) { throw ($errors -join ' | ') }
  $fault = $doc.SelectSingleNode("//*[local-name()='faultstring']")
  if ($fault) { throw $fault.InnerText }

  $sqlNs = 'urn:schemas-microsoft-com:xml-sql'
  $colDefs = New-Object System.Collections.ArrayList
  $schemaCols = $doc.SelectNodes("//*[local-name()='complexType'][@name='row']//*[local-name()='element']")
  foreach ($e in $schemaCols) {
    $label = [string]$e.GetAttribute('field', $sqlNs)
    if (-not $label) { $label = [string]$e.GetAttribute('name') }
    [void]$colDefs.Add(@{ key = [string]$e.GetAttribute('name'); name = [string]$label; type = [string](ConvertTo-ClrTypeName $e.GetAttribute('type')) })
  }

  $cols = New-Object System.Collections.ArrayList
  foreach ($c in $colDefs) { [void]$cols.Add(@{ name = [string]$c.name; type = [string]$c.type }) }

  $inv = [Globalization.CultureInfo]::InvariantCulture
  $rows = New-Object System.Collections.ArrayList
  $truncated = $false
  $rowNodes = $doc.SelectNodes("//*[local-name()='root']/*[local-name()='row']")
  foreach ($r in $rowNodes) {
    if ($rows.Count -ge $maxRows) { $truncated = $true; break }
    $cells = @{}
    foreach ($ch in $r.ChildNodes) { $cells[[string]$ch.LocalName] = [string]$ch.InnerText }
    $row = New-Object object[] $colDefs.Count
    for ($i = 0; $i -lt $colDefs.Count; $i++) {
      $c = $colDefs[$i]
      if (-not $cells.ContainsKey($c.key)) { $row[$i] = $null; continue }
      $txt = [string]$cells[$c.key]
      switch ($c.type) {
        'Int64'    { $row[$i] = [int64]::Parse($txt, $inv) }
        'Double'   { $d = [double]::Parse($txt, [Globalization.NumberStyles]::Float, $inv); if ([double]::IsNaN($d) -or [double]::IsInfinity($d)) { $row[$i] = $null } else { $row[$i] = $d } }
        'Decimal'  { $row[$i] = [double]::Parse($txt, [Globalization.NumberStyles]::Float, $inv) }
        'Boolean'  { $row[$i] = ($txt -eq 'true' -or $txt -eq '1') }
        'DateTime' { $row[$i] = ([datetime]::Parse($txt, $inv, [Globalization.DateTimeStyles]::RoundtripKind)).ToString('yyyy-MM-ddTHH:mm:ss') }
        default    { $row[$i] = $txt }
      }
    }
    [void]$rows.Add($row)
  }
  return @{ columns = $cols; rows = $rows; truncated = $truncated }
}
