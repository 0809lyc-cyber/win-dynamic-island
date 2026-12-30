# Windows Dynamic Island（輕量靈動島）

使用 **Tauri v2（Rust + Windows 內建 WebView2）** 打造的 Windows 靈動島。

- **極低記憶體佔用**：不使用 Electron，直接共用系統內建 WebView2，執行檔體積小、待機記憶體低。
- **滑順動畫**：純 GPU 加速 CSS 彈性展開/收合動畫（支援 60/120Hz）。
- **自動遊戲模式**：偵測到全螢幕遊戲/應用時自動隱藏，並暫停所有背景偵測與動畫，將 CPU/GPU 佔用降到趨近 0%。
- **內建功能**：
  - **音樂控制**：自動讀取 Windows SMTC 媒體資訊（Spotify、YouTube 等）並支援上一首 / 播放暫停 / 下一首。
  - **電量狀態**：顯示筆電電量與充電狀態（桌機自動顯示 AC 電源）。
  - **剪貼簿歷史**：自動紀錄最近 15 筆複製文字，點擊即可重新複製（遊戲模式下自動暫停監聽）。
  - **系統匣控制**：右下角圖示可快速顯示/隱藏靈動島、切換遊戲模式或結束程式。

## 在本機 Windows 開發 / 打包

### 1. 前置需求
- [Node.js 22+](https://nodejs.org/)
- [Rust](https://www.rust-lang.org/tools/install)
- Microsoft C++ Build Tools（安裝 Visual Studio Build Tools 時勾選「使用 C++ 的桌面開發」）

### 2. 安裝依賴與啟動
```bash
npm install
npm run tauri dev
```

### 3. 打包成 Windows `.exe` / `.msi`
```bash
npm run tauri build
```
輸出檔案位於 `src-tauri/target/release/bundle/`。

## 透過 GitHub 自動更新與發布

專案已內建 GitHub Actions（`.github/workflows/release.yml`）。

1. 在 GitHub 建立一個新的 Repository。
2. 推送程式碼：
   ```bash
   git init
   git add .
   git commit -m "Initial commit: Windows Dynamic Island"
   git branch -M main
   git remote add origin https://github.com/你的帳號/你的倉庫名稱.git
   git push -u origin main
   ```
3. 之後每次想發布新版，只要打上版本標籤並推送：
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```
   GitHub Actions 就會自動在雲端編譯 Windows 安裝檔並上傳到 **Releases**！
