#requires -Version 5.1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Data
Add-Type -TypeDefinition @'
using System;
namespace Microsoft.AnalysisServices {
  public class AccessToken {
    public string Token;
    public DateTimeOffset Expires;
    public AccessToken(string token, DateTimeOffset expires, object callback) { Token = token; Expires = expires; }
  }
}
namespace Microsoft.AnalysisServices.AdomdClient {
  public class AdomdConnection : IDisposable {
    public string ConnectionString;
    public Microsoft.AnalysisServices.AccessToken AccessToken { get; set; }
    public bool Opened;
    public bool Disposed;
    public AdomdConnection(string value) { ConnectionString = value; }
    public void Open() {
      if (AccessToken == null) throw new Exception("Bearer token not provided before Open");
      if (AccessToken.Token == "denied") throw new Exception("Access denied");
      Opened = true;
    }
    public void Dispose() { Disposed = true; }
  }
}
'@
. (Join-Path $PSScriptRoot '..\ps\adomd.ps1')
$expires = [DateTimeOffset]::UtcNow.AddMinutes(30).ToString('o')
$connection = Open-TokenConnection 'powerbi://api.powerbi.com/v1.0/myorg/Workspace' "Model 'Quoted'; Catalog" 'synthetic-token' $expires
if (-not $connection.Opened -or $connection.AccessToken.Token -ne 'synthetic-token') { throw 'Explicit bearer authentication was not preserved.' }
$builder = New-Object System.Data.Common.DbConnectionStringBuilder
$builder.set_ConnectionString($connection.ConnectionString)
if ($builder['Initial Catalog'] -ne "Model 'Quoted'; Catalog") { throw 'Catalog name quoting failed.' }
if ($builder.ContainsKey('Password')) { throw 'Token must not be placed in a password connection string.' }
$expired = $false
try { Open-TokenConnection 'powerbi://example' 'Model' 'synthetic-token' ([DateTimeOffset]::UtcNow.AddMinutes(-1).ToString('o')) } catch { $expired = $_.Exception.Message -like '*expired*' }
if (-not $expired) { throw 'Expired tokens must fail before connection.' }
$denied = $false
try { Open-TokenConnection 'powerbi://example' 'Model' 'denied' $expires } catch { $denied = $_.Exception.Message -like '*Access denied*' }
if (-not $denied) { throw 'Server authentication errors must be propagated.' }
Write-Output 'ADOMD bearer authentication regression tests passed.'
