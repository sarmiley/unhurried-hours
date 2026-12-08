param([string]$OutputZip,[string]$TempRoot=$env:TEMP)
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
if(!$OutputZip){$OutputZip=Join-Path $projectRoot '分享包\慢讀隨映_最新版.zip'}
New-Item -ItemType Directory -Path $TempRoot -Force | Out-Null
$TempRoot=(Resolve-Path -LiteralPath $TempRoot).Path
$taskRoot=Join-Path $TempRoot ('分享打包_'+[Guid]::NewGuid().ToString('N'))
$stage=Join-Path $taskRoot '慢讀隨映'
New-Item -ItemType Directory -Path $stage,(Join-Path $stage 'engine'),(Join-Path $stage '授權') -Force | Out-Null
$files=@{
 'engine\mpv.exe'='engine\mpv.exe'
 'engine\d3dcompiler_43.dll'='engine\d3dcompiler_43.dll'
 'engine\播放核心來源.txt'='engine\播放核心來源.txt'
 'engine\mpv-LICENSE.GPL.txt'='授權\mpv-LICENSE.GPL.txt'
 'LICENSE'='授權\LICENSE.txt'
 'motion-director.LICENSE.txt'='授權\motion-director.LICENSE.txt'
 'better-design.LICENSE.txt'='授權\better-design.LICENSE.txt'
 'desktop\WebView2-LICENSE.txt'='授權\WebView2-LICENSE.txt'
 'desktop\WebView2-NOTICE.txt'='授權\WebView2-NOTICE.txt'
}
foreach($source in $files.Keys){Copy-Item -LiteralPath (Join-Path $projectRoot $source) -Destination (Join-Path $stage $files[$source])}
# Compile a separate edition: it never embeds local defaults.
$assembly=[Reflection.Assembly]::LoadFile((Join-Path $projectRoot '慢讀隨映.exe'))
$resources=@{'Microsoft.Web.WebView2.Core.dll'='lib\net462\Microsoft.Web.WebView2.Core.dll';'Microsoft.Web.WebView2.WinForms.dll'='lib\net462\Microsoft.Web.WebView2.WinForms.dll';'WebView2Loader.dll'='runtimes\win-x64\native\WebView2Loader.dll';'WebView2-LICENSE.txt'='LICENSE.txt';'WebView2-NOTICE.txt'='NOTICE.txt'}
foreach($name in $resources.Keys){$dest=Join-Path (Join-Path $taskRoot 'sdk') $resources[$name];New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null;$stream=$assembly.GetManifestResourceStream($name);$out=[IO.File]::Create($dest);try{$stream.CopyTo($out)}finally{$out.Dispose();$stream.Dispose()}}
& (Join-Path $PSScriptRoot 'build-exe.ps1') -SdkRoot (Join-Path $taskRoot 'sdk') -ScratchRoot (Join-Path $taskRoot 'build') -OutputExe (Join-Path $stage '慢讀隨映.exe') -ShareEdition
$built=[Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Join-Path $stage '慢讀隨映.exe')))
if($built.GetManifestResourceNames() -contains 'personal-defaults.json'){throw 'Share edition embeds personal defaults'}
@'
慢讀隨映 · Windows x64 分享版

1. 先完整解壓縮到可以寫入的資料夾，再開啟「慢讀隨映.exe」。不要直接從 ZIP 裡執行。
2. 保留 engine 資料夾，AVI、MKV、TS 等相容播放需要它。不需要 Python。
3. 需要 Microsoft Edge WebView2 Runtime；若開不起來，從微軟官方安裝 Evergreen Runtime：
   https://developer.microsoft.com/microsoft-edge/webview2/#download-section
4. 第一次啟動後自行選擇漫畫、影片或小說資料夾。觀看進度與設定儲存在此程式旁新建的「播放器資料」。
5. 本分享包不包含原使用者的書庫、觀看進度、收藏、個人資料夾設定或測試素材。

漫畫：左右換頁、上下換本，Home/End 首末頁，+/- 縮放，滑鼠返回回到片庫。
小說：支援 TXT、Word（.docx）、EPUB；左右換章、空白鍵翻頁、+/- 字級、T 目錄，下方「排版」可切換背景、字體與直排。
影片：左右按自訂秒數跳轉、上下換片，空白或點影片暫停。音量可調整。畫面一頓一頓時，按 S 或在設定開啟「平滑播放」。
AVI/MKV/TS 等在主視窗內以相容核心播放，操作與一般影片相同，並保留觀看位置。
封存：在「設定」或封存視窗中自行選擇封存資料夾。同磁碟直接移動；跨磁碟先複製核對，再把原檔移到資源回收筒。
刪除仍需確認，並移到 Windows 資源回收筒。
本套件是 Windows x64 版，不是 macOS/手機版，也未包含 WebView2 離線安裝程式。

第三方核心與來源：
mpv：https://mpv.io/  / https://github.com/mpv-player/mpv
本核心的精確版本與 Windows 建置來源見 engine/播放核心來源.txt。
原始碼與授權：https://github.com/mpv-player/mpv/tree/bcde6b93c
Windows 建置腳本：https://github.com/shinchiro/mpv-winbuild-cmake
WebView2 與介面元件授權見「授權」資料夾。
'@ | Set-Content -LiteralPath (Join-Path $stage '先讀我.txt') -Encoding UTF8
$manifest=@(Get-ChildItem -LiteralPath $stage -Recurse -File | Sort-Object FullName | ForEach-Object {
 [pscustomobject]@{path=$_.FullName.Substring($stage.Length+1).Replace('\','/');bytes=$_.Length;sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash}
})
$manifest | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $stage '檔案校驗.json') -Encoding UTF8
New-Item -ItemType Directory -Path (Split-Path -Parent $OutputZip) -Force | Out-Null
$temporaryZip=Join-Path $taskRoot 'package.zip'
Compress-Archive -LiteralPath $stage -DestinationPath $temporaryZip -CompressionLevel Optimal
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($temporaryZip)
try {
 $expected=@($manifest.path | ForEach-Object {'慢讀隨映/'+$_})+@('慢讀隨映/檔案校驗.json')
 $actual=@($zip.Entries | Where-Object {$_.Name} | ForEach-Object {$_.FullName.Replace('\','/')})
 if(@(Compare-Object $expected $actual).Count){throw 'ZIP file list differs from whitelist'}
 foreach($file in $manifest){
   $entry=$zip.GetEntry('慢讀隨映/'+$file.path);if(!$entry){$entry=$zip.Entries | Where-Object {$_.FullName.Replace('\','/') -eq '慢讀隨映/'+$file.path}}
   $stream=$entry.Open();$sha=[Security.Cryptography.SHA256]::Create()
   try{$digest=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','');if($digest -ne $file.sha256){throw ('ZIP hash mismatch: '+$file.path)}}finally{$stream.Dispose();$sha.Dispose()}
 }
}finally{$zip.Dispose()}
Move-Item -LiteralPath $temporaryZip -Destination $OutputZip -Force
$resolved=(Resolve-Path -LiteralPath $taskRoot).Path
if(!$resolved.StartsWith((Join-Path $TempRoot '分享打包_'),[StringComparison]::OrdinalIgnoreCase)){throw 'Unexpected temporary path'}
Remove-Item -LiteralPath $resolved -Recurse -Force
Get-Item -LiteralPath $OutputZip | Select-Object FullName,Length,LastWriteTime
