# 智枢万象 ZSVerse Windows 安装

需要 Windows 10 或 11 x64 和 Microsoft Edge WebView2 Runtime。安装前，用 PowerShell 检查下载文件的 SHA256，与同一 Release 的 `SHA256SUMS.txt` 对照。

```powershell
Get-FileHash -Algorithm SHA256 .\ZSVerse-1.0.0-x64-setup.exe
```

运行安装器，从桌面或开始菜单打开「智枢万象 ZSVerse」。邮箱登录和账户功能需要访问 `https://zhishuverse.cn`。账户服务暂时不可达时，可按仓库首页的步骤运行隔离 Web 演示。

1.0.0 使用首发版本号，rc.27 使用早期候选版本号。两个安装项可并存，共用当前 Windows 用户的 `%LOCALAPPDATA%\ZSVerse\Payathon` 数据目录。切换版本前先关闭正在运行的应用。

从 Windows「已安装的应用」卸载时，保留应用数据选项可继续保留本机数据。用户需要清空数据时，可在卸载界面主动选择删除应用数据。卸载前可将数据目录复制至个人备份位置。
