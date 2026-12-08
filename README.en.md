# Unhurried Hours · 慢讀隨映

[繁體中文](README.md) ｜ **English**

An offline Windows reader and player for comics, novels and videos — all under one quiet lamp.

> This repository holds only the introduction and user guide. It does not include the program or its source code. The app interface is in Traditional Chinese.

## Features

- **Three libraries**: comics (漫畫), videos (影片) and novels (小說) each keep their own root folder, sorting, favorites and search.
- **Large libraries**: start browsing as soon as items appear while file names are still being scanned; the cached list shows first next time.
- **Resume**: your position is remembered, down to the spot within a novel chapter, with the percentage read on the cover.
- **Local**: reads files straight from your computer and uploads nothing.

## Requirements

- Windows
- Microsoft Edge WebView2 Runtime
- Python is not required

## Getting started

1. Double-click `慢讀隨映.exe`, keeping the `engine` folder beside it.
2. Pick comics, videos or novels in the left sidebar.
3. Click 開啟資料夾 (Open folder), or use the ellipsis button next to it to paste a full path.

Settings, cache and progress live in the `播放器資料` folder next to the program; move it together with the app. It holds personal records, so remove it before sharing the program.

## Supported formats

| Type | Formats |
|---|---|
| Novels | TXT (UTF-8 / UTF-16 / Big5 / GBK), DOCX, EPUB. Save old `.doc` files as `.docx` first |
| Video | MP4, WebM, MOV, M4V, OGV, 3GP |
| Video (compatibility window) | AVI, MKV, TS, M2TS, MTS, WMV, FLV, VOB, MPG, MPEG |

The compatibility window plays original files without converting them. A matching extension does not guarantee that every codec, damaged file or protected file will play.

## Library

- **Sort**: name A→Z, Z→A, favorites first; comics can also be sorted by page count. Numbers sort naturally.
- **Favorites**: click the star on a cover or at the top of the viewer.
- **Quick paths**: the ⌄ button beside the app name lists pinned and recent folders (up to 8 recent).
- **Switch folders**: search and filter while viewing; the sidebar can sit left or right and be resized.
- **Delete**: right-click a cover, or use 管理 (Manage) while viewing. After confirmation the item goes to the Windows Recycle Bin.

## Shortcuts

### Comics and videos

| Key | Action |
|---|---|
| ↑ ↓ | Previous / next comic folder or video |
| ← → | Turn comic page / seek video by your set interval |
| Home / End | First / last comic page |
| + / − | Zoom (single page) or image width (continuous) |
| Space | Comic auto-scroll / video play and pause |
| Enter, F11 | Fullscreen |
| Esc | Close the sidebar; press again to return to the library |
| Mouse back button | Return to the library |

Image width in continuous mode accepts 200–3000 px; zoom in single-page mode accepts 25–500%.

### Novels

| Key | Action |
|---|---|
| ← → | Previous / next chapter |
| Space, PageDown | Page forward, continuing into the next chapter |
| Shift + Space, PageUp | Page back |
| ↑ ↓ | Scroll slightly |
| Home / End | Start / end of chapter |
| + / − | Font size |
| T | Table of contents |
| Esc | Close the panel; press again to return to the library |

The 排版 (Layout) panel adjusts font size, line height, page width, paragraph spacing, typeface, background, vertical text, first-line indent and auto-scroll speed.
