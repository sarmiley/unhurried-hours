# Unhurried Hours · 慢讀隨映

[繁體中文](README.md) ｜ **English**

An offline Windows reader and player for comics, novels and videos — all under one quiet lamp.

Unhurried Hours is a Windows desktop app. Point it at the folders where you keep your collection and read comics, read novels and watch videos in one place. Everything stays on your computer: no uploads, no account. The interface is in Traditional Chinese.

### [⬇ Download for Windows](https://github.com/sarmiley/unhurried-hours/releases/latest)

Unzip the whole folder and run `慢讀隨映.exe`. No installation needed.

![Comic library with a continue-reading row and a wall of covers](docs/hero_en.jpg)

## Open it right where you left off

A collection deserves better than a list of folder names. Unhurried Hours lays it out as a wall of covers, puts half-finished titles up front, and takes you back to where you stopped with one click.

### Comics

Turn single pages or scroll continuously, zoom freely, or switch on auto-reading and sit back.

![Comic reader](docs/comic_en.jpg)

### Videos

Your videos get a cover wall too, with the length shown on each one. MP4, MKV, AVI and TS all play in the same window — no second player needed.

![Video library](docs/video_en.jpg)

### Novels

Four backgrounds, three typefaces. Adjust font size, line height and page width until it is easy on your eyes, or read vertically.

![Novel reader with typography settings](docs/novel_en.jpg)

<sub>All titles shown in the screenshots are demo material with AI-generated art.</sub>

## Features

- **Three libraries in one**: comics, videos and novels, each with its own sorting, favorites and search.
- **Comfortable with large collections**: start browsing right away, without waiting for the whole library to be scanned.
- **Resume**: every title remembers where you stopped, with progress shown on its cover.
- **A reading page you can shape**: font size, line height, page width, typeface, background, vertical text and auto-scroll.
- **Two ways to read comics**: single page or continuous scroll, with zoom and auto-reading.
- **No black flash between titles**: the next page, book or video is prepared in the background and swapped in only once it can be shown.
- **New layout (optional)**: click 新介面 at the top right to try it. Sort, favorite and mark titles for archiving or deletion while you watch, and read comics one to three pages at a time or right to left. Click 原介面 to switch back at any time.
- **Daily backup**: progress, favorites, groups and settings are backed up once a day when they change. The last seven are kept and can be restored in Settings.
- **Plays what you have**: MKV, AVI, TS and other videos play right in the main window.
- **Smooth playback**: on by default; matches video playback to your screen's refresh rate so motion stays even. Turn it off in Settings or with S.
- **One-click archive**: move finished titles to an archive folder you choose; files with the same name are never overwritten.
- **Easy to keep tidy**: favorites, quick switching between folders, and removal to the Recycle Bin.

## Supported formats

| Type | Formats |
|---|---|
| Comics | Folders of images |
| Novels | TXT (UTF-8 / UTF-16 / Big5 / GBK), DOCX, EPUB |
| Video | MP4, WebM, MOV, M4V, OGV, 3GP, AVI, MKV, TS, M2TS, MTS, WMV, FLV, VOB, MPG, MPEG |

## How to use

1. Choose comics (漫畫), videos (影片) or novels (小說) in the left sidebar.
2. Click 開啟資料夾 (Open folder) and pick where your collection lives.
3. Click a cover to start.
4. Right-click a cover to archive or delete it. You pick the archive folder the first time and can change it in settings. Archiving across drives copies and verifies first, then sends the original to the Recycle Bin.

### Comic and video shortcuts

| Key | Action |
|---|---|
| ↑ ↓ | Previous / next title |
| ← → | Turn comic page / seek video |
| Home / End | First / last comic page |
| + / − | Zoom / image width |
| Space | Comic auto-reading / video play and pause |
| S | Toggle smooth video playback |
| Enter, F11 | Fullscreen |
| Esc, mouse back button | Back to the library |

### New layout shortcuts

| Key | Action |
|---|---|
| Just type | Search the shelf; also accepts `沒看過` (unread), `看一半` (in progress), `收藏` (favorites) and `#group` |
| 1–9 | Add to / remove from a group |
| F | Favorite |
| X, Delete | Mark for archiving / deletion; files move only after you click 套用 (Apply) |
| Z | Undo the last grouping, favorite or mark |
| D, R, O | Comics: 1 / 2 / 3 pages at once, right to left, shift by one page |
| P | Hide / show the side panel |
| F9 | Pause at once and cover the screen |

### Novel shortcuts

| Key | Action |
|---|---|
| ← → | Previous / next chapter |
| Space, PageDown | Page forward |
| Shift + Space, PageUp | Page back |
| ↑ ↓ | Scroll slightly |
| Home / End | Start / end of chapter |
| + / − | Font size |
| T | Table of contents |
| Esc | Back to the library |

## Requirements

Windows with the Microsoft Edge WebView2 Runtime.

## Build from source

You need Windows, Python 3 and the .NET Framework 4 compiler that ships with Windows.

1. Get the WebView2 SDK: download the NuGet package [Microsoft.Web.WebView2 1.0.4370.26](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4370.26), rename it to `.zip` and extract it anywhere (`.\sdk` below).
2. Get the mpv playback core: follow [engine/播放核心來源.txt](engine/播放核心來源.txt) and put `mpv.exe` and `d3dcompiler_43.dll` into `engine\`.
3. From the project root, run:

```powershell
python build.py
powershell -ExecutionPolicy Bypass -File desktop\build-exe.ps1 -SdkRoot .\sdk -ScratchRoot .\build -ShareEdition
```

`慢讀隨映.exe` appears in the project root.

## License

The source code of this project is released under the [MIT License](LICENSE). Third-party components keep their own licenses: [better-design](better-design.LICENSE.txt) (MIT), [motion-director](motion-director.LICENSE.txt) (CC0), [WebView2 SDK](desktop/WebView2-LICENSE.txt), [mpv](engine/mpv-LICENSE.GPL.txt) (GPL; the repository holds no binaries, the [release download](https://github.com/sarmiley/unhurried-hours/releases/latest) bundles the player core with its source notes).
