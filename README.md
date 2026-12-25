<div align="center">
  <img src="./apps/desktop/layer/renderer/public/icon.svg" alt="页岛" width="76" height="76" />
  <h1>页岛</h1>
  <p>订阅世界，留在本地。</p>
  <p><strong>Windows x64 · 1.0.0</strong> · 基于 Folo 1.19.0 · 独立维护的非官方版本</p>
  <p><a href="https://github.com/RSSNext/Folo">Folo 原项目</a> · <a href="./README.upstream.md">原版 README</a> · <a href="./LICENSE">许可证</a></p>
</div>

页岛是一款面向 Windows 的 RSS 阅读器。把文章链接粘贴到「发现」，就能查找订阅源。默认订阅到本机，阅读、收藏和整理文章都可以在本地完成。需要翻译或总结时，可以接入自己的模型服务。

## 致敬 Folo

打开一篇文章，左侧是订阅，中间是时间线，右侧是正文。我们喜欢 Folo 把发现新来源和专心阅读放在同一个界面里的方式，也希望在离线时继续这样阅读。

感谢 [RSSNext](https://github.com/RSSNext) 和 [Folo 的每一位贡献者](https://github.com/RSSNext/Folo/graphs/contributors)。原版的界面、订阅发现和阅读体验是这个分支的基础。这里保留了[上游原始说明](./README.upstream.md)，也欢迎到[原项目](https://github.com/RSSNext/Folo)支持作者。

页岛由 Folo BYOK Windows 版演进而来，独立维护，与 Folo 官方没有隶属关系。在线发现、账号与其他官方服务仍由 Folo 提供，遵循其服务条款和账号配额。BYOK 指使用自己的 API 密钥。

## 开始阅读

1. **添加订阅**。在「设置 → 通用」确认默认订阅位置为「本机」。在「发现」输入网址或关键词，选好来源后订阅。已知标准 RSS 地址也可以直接添加。本机阅读无需登录。
2. **整理时间线**。在智能文件夹中拖动订阅源，右键可以暂停更新或维护地址。用 Spotlight 高亮关键词，用自动化规则收藏、静默或屏蔽新文章。
3. **准备离线阅读**。点击星标，把本机或云端文章保存到本机。退订后仍能阅读已收藏的正文。断网前可在「设置 → 关于 → 数据迁移」补齐图片。导出 PDF 时会先检查正文图片，缺图时提示重试。
4. **选用 AI**。在「设置 → AI」启用 BYOK，添加提供商，填写地址、模型和密钥，测试后设为默认。只想手动调用时，关闭「通用」里的自动总结和翻译，并检查自动化规则及定时任务。

## 页岛 1.0.0

首个独立版本以 Folo BYOK 1.19.0.26 为基础，沿用三栏布局，采用新的书页和朝阳标志。程序名为 `Yedao.exe`，本地数据目录为 `%APPDATA%\Yedao`。旧版用户请先导出迁移包，再到新版本导入。两个目录独立保存，后续变更不会自动同步。

- **本机订阅**。支持 RSS、Atom、智能文件夹、拖动分类、暂停更新、失效源维护和网页补抓。
- **离线收藏**。把本机和云端文章保存到本机，按链接去重，支持补存图片和导出 PDF。
- **个性化阅读**。通过 Spotlight 高亮关键词，使用自动化规则处理文章。可选 AI 功能包括总结、翻译、对话、时间线整理和定时任务。
- **本机 CLI**。无需登录即可查询本机订阅和收藏，结果以 JSON 输出。

## 哪些功能需要联网

| 场景                                 | 使用条件                                                                                                                                                                    |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 阅读、收藏、搜索、分类、本机 CLI     | 已保存的内容可离线使用。源站只提供摘要时，本机可能没有全文。外部视频和未下载的图片仍需联网。                                                                                |
| 普通 RSS 和 Atom 更新                | 客户端直接访问源站。程序完全退出后不会更新。                                                                                                                                |
| RSSHub                               | 优先使用官方服务。可在「设置 → 订阅源」配置可信的备用实例，默认留空。未登录或官方不可用时，仅符合条件的公开路由会转发。嵌套网址、签名参数及部分授权或限流错误不会自动切换。 |
| AI 总结、翻译、聊天、定时任务        | 需要配置的模型接口可达。定时任务在客户端运行时执行，合并本机订阅和已加载的公开账号订阅，按时间选取最多 20 篇文章的摘录。                                                    |
| 官方发现、账号同步、收件箱及共享列表 | 依赖 Folo 在线服务，部分功能需要登录并受官方配额约束。                                                                                                                      |

**隐私提示**　BYOK 会把处理所需的提示、文章或对话内容发送到指定接口，服务商可能收费。本机订阅也可能被定时任务选中。使用私人订阅时，请先核对任务范围和模型服务商。

## 备份与换机

从「设置 → 关于 → 数据迁移」导出加密的 `.folobackup` 文件。使用至少 8 个字符的密码，把密码和文件分开保管。

- 包含本机订阅、文件夹、文章、阅读和隐藏状态、收藏、已保存图片、自动化、Spotlight、当前身份的 AI 任务、本机对话库、BYOK 配置及密钥，以及界面、快捷键、集成和网络偏好。
- 需另行处理账号登录、其他身份的任务、云端未下载内容、系统启动项、字体文件和外部工具。
- **导入会覆盖对应数据**。程序先用本次密码将目标机当前数据备份至 `%APPDATA%\Yedao\Backups`。只导入可信文件。恢复后的到期任务可能立即调用 API。旧版迁移包仅恢复当时已包含的内容。

## 从源码构建

在 Windows x64 上准备 Git、Node.js 24、Corepack 和项目指定的 pnpm 和系统自带的 `tar.exe`。依赖版本见 [package.json](./package.json)。在 PowerShell 中执行以下命令。

```powershell
git clone https://github.com/kergee/Yedao.git
Set-Location Yedao
corepack pnpm install --frozen-lockfile --ignore-scripts
corepack pnpm run build:packages
corepack pnpm -C apps/desktop run build:electron-vite
```

从 [Electron 官方发布页](https://github.com/electron/electron/releases) 下载与 [桌面依赖](./apps/desktop/package.json) 版本一致的 `electron-v<版本>-win32-x64.zip`，保存为仓库根目录的 `local-electron.zip`。运行打包脚本时会校验首次解包的运行时摘要。

```powershell
node scripts/package-local.mjs
```

在 `local-build` 下找到生成的 `Yedao-<版本>`，运行其中的 `Yedao.exe`。随包的 `YedaoCLI.cmd` 可以只读查询本机数据，例如在程序目录运行 `.\YedaoCLI.cmd timeline --limit 10`。本分支不会自动安装官方更新。

源码构建默认不配置上游 Firebase 推送和 PostHog 分析项目。本机订阅和本机 AI 配置无需这些服务。不要把私人订阅地址、API 密钥或迁移包写入源码或提交到仓库。

## 许可与署名

本项目基于 [RSSNext/Folo 的 0da9abaa2 提交](https://github.com/RSSNext/Folo/commit/0da9abaa2eb88e354ba5ddb927631f4ac3592496)，由页岛项目于 2026 年 12 月 25 日整理并修改。主要改动见上方「页岛 1.0.0」。保留上游版权和许可声明，项目整体遵循 [GNU AGPL v3 及上游附加说明](./LICENSE)。详见[修改及第三方许可说明](./NOTICE.md)。

上游禁止再分发的 `icons/mgc` 商业图标未纳入本仓库。页岛使用开源 MingCute 和原创图标，见[图标署名](./icons/NOTICE.txt)及 [Apache 2.0](./icons/Apache-2.0.txt)。原版 README 中的签名、发布和支持说明适用于官方版本。
