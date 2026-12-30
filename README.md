# 智枢万象 ZSVerse 1.0.33

智枢万象提供 Web 工作台和 Windows 桌面客户端，支持内容创作、图片处理、市场研究与内容库管理。账号、云端任务和钱包功能需要连接在线服务。

[在线工作台](https://zhishuverse.cn/app/) · [Windows 下载](https://zhishuverse.cn/download/) · [安装与校验](docs/windows-installation.md) · [版本说明](docs/release-v1.0.33.md) · [用户手册](docs/downloads/README.md)

## 从源码构建

在 Windows x64 安装 Node.js 22.12 以上版本、Rust MSVC 稳定工具链、Visual Studio C++ 构建工具和 WebView2 Runtime。使用 PowerShell 在仓库根目录运行以下命令。

```powershell
Set-Location 'ZSVerse'
npm ci
npm run web:build
npm run test
Set-Location ..
./Build-ZSVerseWindows.ps1 -OutputDirectory ./windows-release
```

Web 静态文件生成在客户端的 `dist-web` 目录。Windows 打包脚本需要一个新的输出目录，输出 NSIS 安装包和 SHA256SUMS.txt。自行构建的安装包具有独立摘要。

本仓库发布 Web 和桌面客户端源码。许可与安全报告方式见 [LICENSE-STATUS.md](LICENSE-STATUS.md) 和 [SECURITY.md](SECURITY.md)。
