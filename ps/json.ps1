#requires -Version 5.1
# Minimal, dependency-free JSON writer. JavaScriptSerializer chokes on PowerShell-wrapped values
# ("circular reference ... PSParameterizedProperty"), so values are unwrapped and written explicitly.

$script:jsonInv = [Globalization.CultureInfo]::InvariantCulture

function ConvertTo-JsonString([string]$s) {
  $t = $s.Replace('\', '\\').Replace('"', '\"').Replace("`r", '\r').Replace("`n", '\n').Replace("`t", '\t').Replace("`b", '\b').Replace("`f", '\f')
  if ($t -cmatch '[\x00-\x1f]') {
    $t = [regex]::Replace($t, '[\x00-\x1f]', { param($m) ('\u{0:x4}' -f [int][char]$m.Value) })
  }
  return '"' + $t + '"'
}

function Write-Json($v, [System.Text.StringBuilder]$sb) {
  if ($null -ne $v) { $v = $v.PSObject.BaseObject }
  if ($null -eq $v -or $v -is [System.DBNull]) { [void]$sb.Append('null'); return }
  if ($v -is [string]) { [void]$sb.Append((ConvertTo-JsonString $v)); return }
  if ($v -is [char]) { [void]$sb.Append((ConvertTo-JsonString ([string]$v))); return }
  if ($v -is [bool]) { [void]$sb.Append($(if ($v) { 'true' } else { 'false' })); return }
  if ($v -is [double] -or $v -is [single]) {
    if ([double]::IsNaN($v) -or [double]::IsInfinity($v)) { [void]$sb.Append('null') }
    else { [void]$sb.Append(([double]$v).ToString('R', $script:jsonInv)) }
    return
  }
  if ($v -is [decimal] -or $v -is [int] -or $v -is [long] -or $v -is [int16] -or $v -is [byte] -or $v -is [uint16] -or $v -is [uint32] -or $v -is [uint64] -or $v -is [sbyte]) {
    [void]$sb.Append(([IFormattable]$v).ToString($null, $script:jsonInv)); return
  }
  if ($v -is [datetime]) { [void]$sb.Append((ConvertTo-JsonString $v.ToString('yyyy-MM-ddTHH:mm:ss'))); return }
  if ($v -is [System.Collections.IDictionary]) {
    [void]$sb.Append('{')
    $first = $true
    foreach ($k in $v.Keys) {
      if (-not $first) { [void]$sb.Append(',') }
      $first = $false
      [void]$sb.Append((ConvertTo-JsonString ([string]$k)))
      [void]$sb.Append(':')
      Write-Json $v[$k] $sb
    }
    [void]$sb.Append('}')
    return
  }
  if ($v -is [System.Collections.IEnumerable]) {
    [void]$sb.Append('[')
    $first = $true
    foreach ($item in $v) {
      if (-not $first) { [void]$sb.Append(',') }
      $first = $false
      Write-Json $item $sb
    }
    [void]$sb.Append(']')
    return
  }
  [void]$sb.Append((ConvertTo-JsonString ([string]$v)))
}

function ConvertTo-JsonText($value) {
  $sb = New-Object System.Text.StringBuilder
  Write-Json $value $sb
  return $sb.ToString()
}
