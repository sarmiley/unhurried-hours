# 慢讀隨映 · Unhurried Hours

**繁體中文** ｜ [English](README.en.md)

漫畫、小說、影片，收進同一盞燈下的離線閱讀播放器。

慢讀隨映是一款 Windows 桌面應用程式。指向你放作品的資料夾，就能在同一個介面裡看漫畫、讀小說、播影片。所有內容都留在你的電腦裡，不上傳，不需要帳號。

### [⬇ 下載 Windows 版](https://github.com/sarmiley/unhurried-hours/releases/latest)

解壓縮整個資料夾，開啟 `慢讀隨映.exe` 就能用，不必安裝。

![慢讀隨映的漫畫書庫：接著看與封面牆](docs/hero.jpg)

## 翻開就是上次那一頁

硬碟裡的收藏，不該只是一串資料夾名稱。慢讀隨映把它們排成一面封面牆，看到一半的作品放在最前面「接著看」，點一下就回到上次停下的地方。

### 看漫畫

單張翻頁或連續捲動，自由縮放；想放著慢慢看，開自動閱讀就好。

![漫畫閱讀畫面](docs/comic.jpg)

### 看影片

影片一樣是一面封面牆。MP4、MKV、AVI、TS 都在同一個視窗裡播，不必另外找播放器。

![影片片庫](docs/video.jpg)

### 讀小說

紙本、暮色、夜間、純白四種背景，黑體、明體、楷體三種字體。字級、行距、版面寬度調到眼睛舒服為止，也能直排閱讀。

![小說閱讀與排版設定](docs/novel.jpg)

<sub>畫面中的作品皆為示範用素材，插圖由 AI 生成。</sub>

## 特色

- **三合一書庫**：漫畫、影片、小說分開收藏，各有自己的排序、收藏與搜尋。
- **大型書庫也順手**：選好資料夾立刻開始瀏覽，不必等整個書庫掃描完。
- **接著看**：記住每一部作品看到哪裡，封面直接顯示進度。
- **舒服的閱讀版面**：字級、行距、版面寬度、字體、背景色、直排與自動捲動都能調整。
- **漫畫兩種讀法**：單張翻頁或連續捲動，可縮放、可自動閱讀。
- **格式不挑**：MKV、AVI、TS 等影片同樣直接在主視窗播放。
- **平滑播放**：預設開啟，讓影片畫面配合螢幕更新頻率播放，避免一頓一頓；可在設定或按 S 關閉。
- **一鍵封存**：看完想收起來的作品，移到你自己指定的封存資料夾，不覆蓋同名檔案。
- **好整理**：我的最愛、常用資料夾快速切換、不要的作品直接送到資源回收筒。

## 支援格式

| 類型 | 格式 |
|---|---|
| 漫畫 | 以資料夾收納的圖片 |
| 小說 | TXT（UTF-8／UTF-16／Big5／GBK）、DOCX、EPUB |
| 影片 | MP4、WebM、MOV、M4V、OGV、3GP、AVI、MKV、TS、M2TS、MTS、WMV、FLV、VOB、MPG、MPEG |

## 使用方式

1. 在左側選擇漫畫、影片或小說。
2. 按「開啟資料夾」，選擇存放作品的位置。
3. 點封面開始觀看。
4. 在封面上按右鍵可以封存或刪除。第一次封存時選擇封存資料夾，之後可在設定中更改。跨磁碟封存會先複製並核對，再把原檔移到資源回收筒。

### 漫畫與影片快捷鍵

| 按鍵 | 功能 |
|---|---|
| ↑ ↓ | 上一部／下一部 |
| ← → | 漫畫換頁／影片快轉倒退 |
| Home / End | 漫畫第一頁／最後一頁 |
| + / − | 縮放／調整圖片寬度 |
| 空白鍵 | 漫畫自動閱讀／影片播放暫停 |
| S | 影片平滑播放開／關 |
| Enter、F11 | 全螢幕 |
| Esc、滑鼠返回鍵 | 回到書庫 |

### 小說快捷鍵

| 按鍵 | 功能 |
|---|---|
| ← → | 上一章／下一章 |
| 空白鍵、PageDown | 往後翻頁 |
| Shift + 空白鍵、PageUp | 往前翻頁 |
| ↑ ↓ | 小幅捲動 |
| Home / End | 章首／章尾 |
| + / − | 字級 |
| T | 目錄 |
| Esc | 回到書庫 |

## 系統需求

Windows，以及 Microsoft Edge WebView2 Runtime。

## 自行編譯

需要 Windows、Python 3，以及系統內建的 .NET Framework 4 編譯器。

1. 取得 WebView2 SDK：下載 NuGet 套件 [Microsoft.Web.WebView2 1.0.4370.26](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4370.26)，副檔名改成 `.zip` 後解壓縮到任一資料夾（下例為 `.\sdk`）。
2. 取得 mpv 播放核心：依 [engine/播放核心來源.txt](engine/播放核心來源.txt) 下載，把 `mpv.exe` 與 `d3dcompiler_43.dll` 放進 `engine\`。
3. 在專案根目錄依序執行：

```powershell
python build.py
powershell -ExecutionPolicy Bypass -File desktop\build-exe.ps1 -SdkRoot .\sdk -ScratchRoot .\build -ShareEdition
```

完成後根目錄會出現 `慢讀隨映.exe`。

## 授權

本專案原始碼以 [MIT 授權](LICENSE) 釋出。第三方元件依各自授權：[better-design](better-design.LICENSE.txt)（MIT）、[motion-director](motion-director.LICENSE.txt)（CC0）、[WebView2 SDK](desktop/WebView2-LICENSE.txt)、[mpv](engine/mpv-LICENSE.GPL.txt)（GPL；本倉庫原始碼不含執行檔，[下載版](https://github.com/sarmiley/unhurried-hours/releases/latest)內附播放核心與來源說明）。
