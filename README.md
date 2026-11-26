# AI 启动器

自动检测电脑上的 AI 软件，统一启动，并在详情页查看套餐、API 价格、高峰时段、余额和本机用量。

由李zzv和Claude大小姐制作 · [B 站](https://space.bilibili.com/303144029) · [GitHub](https://github.com/lizzv439)

## 使用

- 安装：运行 `dist\AI 启动器 Setup 0.1.0.exe`。
- 呼出：Ctrl+Alt+Space（可在「设置」里改）。关掉窗口会缩到托盘，在托盘菜单里退出。
- 左栏右键：查看路径、在资源管理器中显示、修改路径、恢复自动检测、更换图标。
- 余额：在 DeepSeek / Kimi 详情页填 API Key；ChatGPT / Claude 需要组织的 Admin Key，显示的是近 30 天费用。Key 用 Windows DPAPI 加密后只存在本机。

## 开发

```powershell
npm install
npm start
npm run dist
```

`.npmrc` 把 Electron 的下载源指向了 npmmirror。如果 `npm install` 后没有 `node_modules\electron\dist\electron.exe`，运行 `node node_modules\electron\install.js`。

| 文件 | 作用 |
| --- | --- |
| `data/catalog.json` | 每个 AI 的检测规则、官网、网页版和下载地址 |
| `data/policies.json` | 详情页的套餐、价格、高峰时段，带核实日期 |
| `main/detect.ps1` | 扫描卸载注册表、MSIX、开始菜单和 PATH |
| `main/icons.ps1` | 批量取出 exe 的 128px 图标 |
| `main/focus.ps1` | 把已运行的程序切到前台 |

调试截图：设置环境变量 `LAUNCHER_SHOT=out.png` 后启动，程序会在 9 秒后截图并退出；可以再用 `LAUNCHER_JS` 在截图前执行一段页面脚本。

价格和政策经常变，`policies.json` 需要定期核实更新。
