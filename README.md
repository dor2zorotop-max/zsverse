# 智枢万象 ZSVerse

给闲鱼和小红书创作者使用的 AI 运营工作台。用对话整理商品亮点、生成文案和分析参考图片，在 Image Studio 处理配图，并把选定内容保存到素材库或导出为发布材料。

![智枢 AI 助手](咸鱼AI运营助手.v1/public/product/assistant.webp)

[市场研究截图](咸鱼AI运营助手.v1/public/product/research.webp) · [内容创作截图](咸鱼AI运营助手.v1/public/product/copywriting.webp) · [Windows 登录](docs/windows-login.png)

## 体验

- 官网域名为 `zhishuverse.cn`。公网工作台受备案门控，评委可以使用下面的本地演示或赛事平台内的演示材料。 [官网](https://zhishuverse.cn/)
- Windows 需要 Windows 10 或 11 x64 和 Edge WebView2 Runtime。下载页中的受控验收包需在经营方已有受控环境中登录正式 API。普通网络可以检查安装、品牌和启动界面，完整交互可运行下方本地 Web。 [Windows Releases](https://github.com/dor2zorotop-max/zsverse/releases)

## 技术架构

Web 使用 React、TypeScript、Ant Design 和 Vite。Windows 使用 Tauri、Rust 和 SQLite。统一 Rust Axum API 连接 PostgreSQL，负责账户、素材、任务、支付记录和额度查询。Worker 调用服务端 AI 供应商，业务记录通过稳定账户 UUID 关联。

支付设计由服务端持久化商户请求号，创建支付宝托管购买入口，随后主动查单和验签。支付宝托管积分由渠道查询，内部账本保留业务历史，避免同一笔充值形成两个可消费余额。

## 本地开发

需要 Node.js 22.13+、Rust 1.88+ 和 PostgreSQL。以下示例使用 PowerShell。先在专用本地 PostgreSQL 实例以数据库管理员身份执行。

```sql
CREATE ROLE credits_test LOGIN PASSWORD 'replace_me';
CREATE DATABASE xianyu_credits_test OWNER credits_test;
COMMENT ON DATABASE xianyu_credits_test IS 'XIANYU_ISOLATED_TEST_ONLY';
```

在终端一启动 API。示例中的测试供应商和测试支付只产生本地测试记录。

```powershell
cd backend
Get-Content .env.example | ForEach-Object {
  if ($_ -match '^([A-Z_0-9]+)=(.*)$') { Set-Item "Env:$($Matches[1])" $Matches[2] }
}
$env:PORT = '8890'
cargo run --locked --bin xianyu-commercial-backend -- --migrate
cargo run --locked --bin xianyu-commercial-backend
```

在终端二启动 Web，打开 `http://127.0.0.1:5184/`，注册本地测试账号。

```powershell
cd 咸鱼AI运营助手.v1
npm ci
npm run web:dev
```

Web 生产构建使用 `npm run web:build`。Windows 开发需要 Visual Studio C++ Build Tools、Windows SDK 和 WebView2，使用 `npm run desktop:dev`，可通过 `npm run desktop:build` 生成自建候选。生产供应商、短信与支付配置由部署方自行管理。 [环境变量示例](backend/.env.example) · [安全说明](SECURITY.md)

如需体验聊天、生图和钱包，请在本地注册一个 `@example.test` 测试账户。在载入示例环境变量的 API 终端另行运行 `cargo run --locked --bin xianyu-commercial-backend -- --authorize-tester demo@example.test`，将地址替换为刚注册的测试账户，再重新登录。测试积分可通过隔离 API 的 `GET /v1/catalog`、`POST /v1/orders` 和 `POST /v1/orders/{id}/mock-pay` 注入。订单请求包含从目录取得的 `skuVersion`、自建的唯一 `idempotencyKey` 和 `paymentMethod: "mock"`，确认请求提交空 JSON。所有请求都使用本地测试账户认证。

赛事安装包由仓库中的 `Build-PayathonWindows.ps1` 构建。它的本机数据目录为当前用户的 `%LOCALAPPDATA%/ZSVerse/Payathon`，在本机环境中通过安装和启动验证。正式登录的可达性取决于当前域名准入。 [Windows 预发行](https://github.com/dor2zorotop-max/zsverse/releases/tag/v4.0.0-rc.27)

## 源码授权

仓库提供赛事源码查阅。项目开源许可证待权利方确认。 [授权状态](LICENSE-STATUS.md)
