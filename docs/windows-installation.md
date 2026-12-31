# Windows 1.0.34 安装

从 [官网](https://zhishuverse.cn/download/) 或 [正式发布页](https://github.com/dor2zorotop-max/zsverse/releases/tag/v1.0.34) 下载 `ZSVerse-1.0.34-x64-setup.exe` 和 `SHA256SUMS.txt`。使用 Windows 10 或 11 x64，并安装 Microsoft Edge WebView2 Runtime。

在下载目录运行以下命令，对照 [SHA256SUMS.txt](../releases/v1.0.34/SHA256SUMS.txt) 检查摘要。

```powershell
Get-FileHash -Algorithm SHA256 .\ZSVerse-1.0.34-x64-setup.exe
```

本次安装包共 16,214,202 字节，尚未签名。浏览器和 Windows 可能显示风险提示。核验来源和摘要后，按安装向导完成安装。
