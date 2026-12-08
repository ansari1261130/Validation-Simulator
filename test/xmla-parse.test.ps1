#requires -Version 5.1
# Unit test for ps/xmla.ps1 using a response shaped like the real XMLA rowset (null cells are omitted by the server).
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\ps\xmla.ps1')
. (Join-Path $PSScriptRoot '..\ps\json.ps1')
$fail = 0
function Check($name, $cond) { if ($cond) { Write-Output "  ok  $name" } else { Write-Output "FAIL  $name"; $script:fail++ } }

$ns = 'xmlns="urn:schemas-microsoft-com:xml-analysis:rowset" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:sql="urn:schemas-microsoft-com:xml-sql"'
$sample = @"
<return xmlns="urn:schemas-microsoft-com:xml-analysis"><root $ns>
<xsd:schema targetNamespace="urn:schemas-microsoft-com:xml-analysis:rowset" elementFormDefault="qualified">
 <xsd:element name="root"><xsd:complexType><xsd:sequence minOccurs="0" maxOccurs="unbounded"><xsd:element name="row" type="row"/></xsd:sequence></xsd:complexType></xsd:element>
 <xsd:complexType name="row"><xsd:sequence>
  <xsd:element sql:field="Partner[PartnerOne Name]" name="Partner_x005B_PartnerOne_x0020_Name_x005D_" type="xsd:string" minOccurs="0"/>
  <xsd:element sql:field="Date[Month Start]" name="Date_x005B_Month_x0020_Start_x005D_" type="xsd:dateTime" minOccurs="0"/>
  <xsd:element sql:field="Date[Is Open]" name="Date_x005B_Is_x0020_Open_x005D_" type="xsd:boolean" minOccurs="0"/>
  <xsd:element sql:field="[V1]" name="_x005B_V1_x005D_" type="xsd:double" minOccurs="0"/>
  <xsd:element sql:field="[V2]" name="_x005B_V2_x005D_" type="xsd:long" minOccurs="0"/>
 </xsd:sequence></xsd:complexType>
</xsd:schema>
<row><Partner_x005B_PartnerOne_x0020_Name_x005D_>Arrow &amp; Co "HQ"</Partner_x005B_PartnerOne_x0020_Name_x005D_><Date_x005B_Month_x0020_Start_x005D_>2026-07-01T00:00:00</Date_x005B_Month_x0020_Start_x005D_><Date_x005B_Is_x0020_Open_x005D_>true</Date_x005B_Is_x0020_Open_x005D_><_x005B_V1_x005D_>8139393.403</_x005B_V1_x005D_><_x005B_V2_x005D_>42</_x005B_V2_x005D_></row>
<row><Partner_x005B_PartnerOne_x0020_Name_x005D_>Second</Partner_x005B_PartnerOne_x0020_Name_x005D_><_x005B_V1_x005D_>1.5E+3</_x005B_V1_x005D_></row>
<row><_x005B_V1_x005D_>7</_x005B_V1_x005D_></row>
</root></return>
"@

$r = ConvertFrom-XmlaRowset $sample 100
Check 'column count and order'      ($r.columns.Count -eq 5 -and $r.columns[0].name -eq 'Partner[PartnerOne Name]' -and $r.columns[3].name -eq '[V1]')
Check 'column types'                (($r.columns | ForEach-Object { $_.type }) -join ',' -eq 'String,DateTime,Boolean,Double,Int64')
Check 'row count'                   ($r.rows.Count -eq 3)
Check 'string value (escapes)'      ($r.rows[0][0] -eq 'Arrow & Co "HQ"')
Check 'datetime iso'                ($r.rows[0][1] -eq '2026-07-01T00:00:00')
Check 'boolean'                     ($r.rows[0][2] -eq $true)
Check 'double invariant'            ($r.rows[0][3] -eq 8139393.403)
Check 'int64'                       ($r.rows[0][4] -eq 42)
Check 'omitted null cells stay null in position' ($null -eq $r.rows[1][1] -and $null -eq $r.rows[1][2] -and $r.rows[1][3] -eq 1500 -and $null -eq $r.rows[1][4])
Check 'all-null leading cells'      ($null -eq $r.rows[2][0] -and $r.rows[2][3] -eq 7)
$t = ConvertFrom-XmlaRowset $sample 2
Check 'maxRows truncation'          ($t.rows.Count -eq 2 -and $t.truncated -eq $true)

$err = "<return xmlns=""urn:schemas-microsoft-com:xml-analysis""><root $ns><Exception/><Messages><Error ErrorCode=""-1"" Description=""The database 'X' does not exist."" Source=""Msmdsrv""/></Messages></root></return>"
$threw = $false; try { ConvertFrom-XmlaRowset $err 10 | Out-Null } catch { $threw = $_.Exception.Message -like "*does not exist*" }
Check 'server error becomes exception' $threw

$empty = "<return xmlns=""urn:schemas-microsoft-com:xml-analysis""><root $ns><xsd:schema><xsd:complexType name=""row""><xsd:sequence><xsd:element sql:field=""[V1]"" name=""_x005B_V1_x005D_"" type=""xsd:double""/></xsd:sequence></xsd:complexType></xsd:schema></root></return>"
$e = ConvertFrom-XmlaRowset $empty 10
Check 'empty result keeps columns'  ($e.rows.Count -eq 0 -and $e.columns.Count -eq 1)

# --- JSON writer (regression: Sort-Object output + nested hashtable broke JavaScriptSerializer) ---
$sorted = @('b', 'a' | Sort-Object)
$payload = @{ id = 7; ok = $true; data = @{ catalogs = $sorted; rows = $r.rows; columns = $r.columns; truncated = $false; n = $null; big = [int64]9007199254740991; pi = 3.14159; nan = [double]::NaN; text = "quote`" back\ nl`n tab`t ctrl$([char]1) é中" } }
$text = ConvertTo-JsonText $payload
$back = $text | ConvertFrom-Json
Check 'json: sorted strings and nesting'  (($back.data.catalogs -join ',') -eq 'a,b' -and $back.id -eq 7 -and $back.ok -eq $true)
Check 'json: row values survive'          ($back.data.rows[0][0] -eq 'Arrow & Co "HQ"' -and $back.data.rows[0][3] -eq 8139393.403 -and $null -eq $back.data.rows[1][4])
Check 'json: columns survive'             ($back.data.columns[3].name -eq '[V1]' -and $back.data.columns[3].type -eq 'Double')
Check 'json: null / NaN become null'      ($null -eq $back.data.n -and $null -eq $back.data.nan)
Check 'json: numbers'                     ($back.data.big -eq 9007199254740991 -and $back.data.pi -eq 3.14159)
Check 'json: special characters'          ($back.data.text -eq "quote`" back\ nl`n tab`t ctrl$([char]1) é中")
$arr = ConvertTo-JsonText @{ empty = @(); one = @('x') }
Check 'json: empty and single arrays'     ($arr -eq '{"empty":[],"one":["x"]}' -or $arr -eq '{"one":["x"],"empty":[]}')

if ($fail) { Write-Output "$fail failure(s)"; exit 1 } else { Write-Output 'xmla parser: all passed' }
