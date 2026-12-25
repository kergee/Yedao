# 页岛 1.0.8 修改及第三方许可说明

2026-12-25 · Windows x64 · 独立维护的非官方衍生版本

感谢 RSSNext、Folo Team 和所有上游贡献者。[Folo 原项目](https://github.com/RSSNext/Folo)及[来源提交](https://github.com/RSSNext/Folo/commit/0da9abaa2eb88e354ba5ddb927631f4ac3592496)保留原作者的提交记录。页岛的首次提交是独立源码快照，提交者不主张对上游代码的独占权利。

页岛修改了桌面程序及共享模块，增加本机 RSS、离线收藏、图片存储、历史文章维护、数据迁移、AI 自带密钥、本机自动化、定时任务、智能文件夹、CLI 及 Windows 打包支持，调整了程序标识、图标、界面和本地化文案。

1.0.1 至 1.0.4 增加本机订阅源发现、分服务代理和网络诊断，统一图片与其他请求的代理设置，并移除桌面端的增强设置总开关。相对于本机试用构建，整理了工作区、构建命令和文档，将打包脚本原先从 Forge 配置提取的模块清单保存为 `scripts/runtime-modules.json`，移除上游默认推送和分析项目配置。不会提供上游签名证书或个人凭据。

1.0.5 和 1.0.6 改进了本机智能文件夹的双击操作，支持展开与折叠，并避免重复跳转。

1.0.7 移除界面语言选择器中的翻译完成度百分比及对应的构建统计，保留全部语言资源。

1.0.8 将 Windows 桌面通知设置接入本机自动化，支持免登录测试、规则编辑、免打扰时段及本机通知历史。通知偏好随数据迁移，通知历史仅保存在本机。

## 许可证

- 整体项目沿用 [GNU AGPL v3 及上游附加说明](./LICENSE)。保留原有版权、免责和许可声明。上游 `icons/mgc` 不在本仓库中。
- [Electron 主进程](./apps/desktop/layer/main/package.json)声明 [GPL-3.0-only](./LICENSES/GPL-3.0-only.txt)，[共享工具](./packages/internal/utils/package.json)声明 [MIT](./LICENSES/MIT.txt)。各子包的原有许可声明予以保留。
- 开源 MingCute 图标由 MingCute Design 提供，适用 [Apache 2.0](./icons/Apache-2.0.txt)。映射和修改说明见[图标署名](./icons/NOTICE.txt)。
- Folo、RSSHub 和各服务商的名称及标识归各自权利人所有，用于说明来源或标识相应服务。项目没有获得这些服务商的官方背书。
- 外部依赖按各自许可提供。本仓库仅发布源码，不包含 Electron 运行时或已安装的依赖。分发编译产物时还需核对所打包依赖的许可和对应源码要求。
