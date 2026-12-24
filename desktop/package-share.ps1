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

影片可單擊暫停或繼續，雙擊、按 F11 或右上角按鈕切換無邊框全螢幕。全螢幕控制列閒置五秒後收起，移動滑鼠可叫回，拖曳進度條時會保持顯示。
書庫可切換「大封面」與「清單」。開啟「依群組顯示」後，點群組查看作品，按「上一層」或滑鼠返回鍵退出。未分組作品直接列在群組下方，可拖曳單項或已選作品到群組。
漫畫、影片、小說的群組與標籤各自獨立，同名分類可分別管理。舊版混合分類會按作品類型拆分，沒有作品的舊分類可在「群組與標籤」指定歸屬。
「群組與標籤」可搜尋、篩選或管理分類。點作品旁的 ＋ 可編輯單項分類。
按「多選」勾選作品，或直接按住 Ctrl 點選起點。按住 Shift 點另一項連選整段，Ctrl＋Shift 追加區間，Ctrl＋A 全選，Esc 取消。選好後，再選「加入群組」或「移出群組」，可一次勾選多個群組。只變更分類，不移動原檔。
漫畫：左右換頁、上下換本，Home/End 首末頁，+/- 縮放，滑鼠返回回到片庫。
小說：支援 TXT、Word（.docx）、EPUB；左右換章、空白鍵翻頁、+/- 字級、T 目錄，下方「排版」可切換背景、字體與直排。
影片：左右按自訂秒數跳轉、上下換片，空白或點影片暫停。音量可調整。畫面一頓一頓時，按 S 或在設定開啟「平滑播放」。
新介面
按右上角「新介面」切換，按「原介面」換回；程式會記住選擇。兩邊用同一份書庫、進度、收藏與群組。
• 找：在書架上直接打字，空白隔開多個條件。可打「沒看過」「看一半」「收藏」，或用 #名稱 找群組與標籤。
• 看：點封面直接開始看。右側面板可收藏、歸類、封存，按 P 收起；全螢幕只留畫面。
• 歸類：按數字鍵 1～9 放進或移出群組；在面板的群組上按右鍵可排到最前面。書架上也能把封面拖到左邊的群組。
• 清理：X 標記封存、Delete 標記刪除，畫面會自動跳到下一件。標記不會動到檔案，在「待處理」按套用才會搬移；刪除會進資源回收筒。
• 復原：按 Z 取消剛才的歸類、收藏或標記。已經套用的搬移不能用 Z 復原。
• 漫畫：D 切換一次看 1、2、3 頁，R 從右至左，O 錯開一頁；點畫面左右兩側或滾動滑鼠也能翻頁。
• 預覽：滑鼠停在頁數條或影片進度條上，會顯示那個位置的畫面。
• 遮幕：F9 立刻停下影片並蓋住畫面，再按一次回來。
• 封面大小：在書架上按住 Ctrl 滾動滑鼠。
• 影片時長：片庫裡資料夾名稱的右邊會顯示片長。MP4、M4V、MOV 的片長與預覽圖直接從檔案讀取，不必等播放核心。
• 預先備好：一開程式就在背後準備整個影片庫的預覽圖與片長，停在漫畫頁、看漫畫時也會繼續；做好的下次開啟直接使用。看影片時放慢，封存與刪除時暫停。
• 直接點開：在影片頁時，播放核心先在背後待命；片庫在傳統硬碟時，畫面上影片的開頭也會先讀好。點下去就播，連續按下一部也不用等。離開影片頁一分鐘後自動收掉。
• 漫畫封面：第一頁的圖檔壞掉時，自動改用後面第一張能看的頁；第一頁補好後會自動換回。

備份與當掉後恢復（兩種介面都有）
進度、收藏、群組與設定有變更時，每天備份一次，保留最近七天，放在「播放器資料\backup」。要換回時，到「設定」按「還原…」。
觀看時若畫面意外關閉，會自動回到剛才的作品與位置。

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
