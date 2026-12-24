param([Parameter(Mandatory=$true)][string]$SdkRoot,[Parameter(Mandatory=$true)][string]$ScratchRoot,[string]$OutputExe,[switch]$ShareEdition,[string]$PersonalDefaults)
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
New-Item -ItemType Directory -Path $ScratchRoot -Force | Out-Null
$html=Get-Content -LiteralPath (Join-Path $projectRoot 'index.html') -Raw -Encoding utf8
$bridge=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'native-bridge.js') -Raw -Encoding utf8
$bridge+="`n"+(Get-Content -LiteralPath (Join-Path $PSScriptRoot 'compatible-video.js') -Raw -Encoding utf8)
$html=$html.Replace('</body>',"<script>$bridge</script></body>")
$htmlPath=Join-Path $ScratchRoot 'desktop.html'
[IO.File]::WriteAllText($htmlPath,$html,[Text.UTF8Encoding]::new($false))
Add-Type -AssemblyName System.Drawing
$bitmap=New-Object Drawing.Bitmap(64,64)
$graphics=[Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode=[Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.Clear([Drawing.Color]::Transparent)
$shape=New-Object Drawing.Drawing2D.GraphicsPath
$shape.AddArc(3,3,24,24,180,90);$shape.AddArc(37,3,24,24,270,90);$shape.AddArc(37,37,24,24,0,90);$shape.AddArc(3,37,24,24,90,90);$shape.CloseFigure()
$brush=New-Object Drawing.SolidBrush([Drawing.Color]::FromArgb(237,81,72));$graphics.FillPath($brush,$shape)
$pen=New-Object Drawing.Pen([Drawing.Color]::White,3)
$graphics.DrawLines($pen,[Drawing.PointF[]]@([Drawing.PointF]::new(16,19),[Drawing.PointF]::new(16,44),[Drawing.PointF]::new(32,49),[Drawing.PointF]::new(48,44),[Drawing.PointF]::new(48,19),[Drawing.PointF]::new(32,24),[Drawing.PointF]::new(16,19)))
$graphics.DrawLine($pen,32,24,32,49)
$icon=[Drawing.Icon]::FromHandle($bitmap.GetHicon())
$iconPath=Join-Path $ScratchRoot 'player.ico'
$stream=[IO.File]::Create($iconPath);$icon.Save($stream);$stream.Dispose();$icon.Dispose();$graphics.Dispose();$bitmap.Dispose();$pen.Dispose();$brush.Dispose();$shape.Dispose()
$compiler='C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$output=if($OutputExe){$OutputExe}else{Join-Path $projectRoot '慢讀隨映.exe'}
$core=Join-Path $SdkRoot 'lib\net462\Microsoft.Web.WebView2.Core.dll'
$forms=Join-Path $SdkRoot 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'
$loader=Join-Path $SdkRoot 'runtimes\win-x64\native\WebView2Loader.dll'
$arguments=@('/nologo','/target:winexe','/platform:x64','/optimize+',"/out:$output","/win32icon:$iconPath","/win32manifest:$(Join-Path $PSScriptRoot 'app.manifest')",'/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Web.Extensions.dll',"/r:$core","/r:$forms","/resource:$htmlPath,index.html","/resource:$core,Microsoft.Web.WebView2.Core.dll","/resource:$forms,Microsoft.Web.WebView2.WinForms.dll","/resource:$loader,WebView2Loader.dll","/resource:$(Join-Path $SdkRoot 'LICENSE.txt'),WebView2-LICENSE.txt","/resource:$(Join-Path $SdkRoot 'NOTICE.txt'),WebView2-NOTICE.txt",(Join-Path $PSScriptRoot 'PlayerHost.cs'))
$arguments+=(Join-Path $PSScriptRoot 'NativeFolderPicker.cs')
$arguments+=(Join-Path $PSScriptRoot 'MediaFileActions.cs')
$arguments+=(Join-Path $PSScriptRoot 'CompatibleVideo.cs')
$arguments+=(Join-Path $PSScriptRoot 'Mp4Cover.cs')
$arguments+=(Join-Path $PSScriptRoot 'DiskQueue.cs')
$arguments+=(Join-Path $PSScriptRoot 'DirectoryScan.cs')
if($ShareEdition){$arguments+='/define:SHARE_EDITION'}
# Optional local defaults (gitignored); never embedded in the share edition.
if(!$ShareEdition){
 $defaults=if($PersonalDefaults){$PersonalDefaults}else{Join-Path $PSScriptRoot 'personal-defaults.local.json'}
 if(Test-Path -LiteralPath $defaults){$arguments+="/resource:$defaults,personal-defaults.json"}
}
& $compiler @arguments
if($LASTEXITCODE -ne 0){throw 'C# compilation failed'}
Get-Item -LiteralPath $output | Select-Object FullName,Length
