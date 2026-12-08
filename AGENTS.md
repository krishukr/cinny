# Cinny Fork 维护指南

本仓库是 `krishukr/cinny`，上游是 `cinnyapp/cinny`，双方的开发分支均为 `dev`。同步上游时，保留下面列出的 fork 行为；上游已提供等效功能时，优先复用上游实现，避免维护两套逻辑。开发与构建说明见 [`HACKING.md`](HACKING.md)。

## Fork 特性

### Web Push 与通知

- 通过浏览器 Web Push、Service Worker 和自托管 Sygnal 接收后台通知。部署参数在 [`config.json`](config.json) 的 `pushNotificationDetails` 下，包括网关 URL、VAPID 公钥和应用 ID；部署步骤见 [`docs/sygnal-setup.md`](docs/sygnal-setup.md)。不要提交 VAPID 私钥或部署用 `.env`。
- Web Push 和应用内通知分别设置。启用 Web Push 时，页面在后台不再重复发送应用内通知；应用内通知可显示消息正文，后台加密消息只显示通用提示。推送支持普通消息、贴纸、加密消息和邀请，并有通用兜底通知。
- 点击消息通知应打开对应房间和事件，点击邀请应打开邀请收件箱。验证时覆盖应用已打开和从通知冷启动两种情况；冷启动需要等待同步后再定位事件。未读清零时清理已显示的推送通知；应用角标仅在浏览器支持时更新。
- 通知设置支持重建当前浏览器的推送订阅，也支持清除账号在 homeserver 上注册的所有推送器；两种操作的影响范围不同。
- 主要入口：[`src/sw.ts`](src/sw.ts)、[`src/sw/pushNotification.ts`](src/sw/pushNotification.ts)、[`src/app/features/settings/notifications/`](src/app/features/settings/notifications/)、[`ClientNonUIFeatures.tsx`](src/app/pages/client/ClientNonUIFeatures.tsx) 和 [`ToRoomEvent.tsx`](src/app/pages/client/ToRoomEvent.tsx)。

### 房间与在线状态

- 首页、空间侧栏、搜索和「添加已有房间」有房间头像显示逻辑，用户资料的共同房间列表也显示头像。「添加已有房间」还显示房间所属空间，便于区分同名房间。上游 5.x 已有房间头像开关和按活跃时间排序，迁移时不要再新增一套头像设置。
- 用户状态提示在有有效时间戳且用户非在线时显示「最后在线」。本地窗口聚焦时上报在线，失焦时上报暂离；缺少本地状态时尝试向 homeserver 查询，不应把缺失时间戳显示为有效时间。相关代码在 [`useUserPresence.ts`](src/app/hooks/useUserPresence.ts)、[`Presence.tsx`](src/app/components/presence/Presence.tsx) 和 `ClientNonUIFeatures.tsx`。

### PWA 与上游同步

- [`public/manifest.json`](public/manifest.json) 允许横屏和竖屏；[`src/index.tsx`](src/index.tsx) 在已有 Service Worker 的应用发现更新时提供刷新提示。
- [`.github/pull.yml`](.github/pull.yml) 配置从 `cinnyapp:dev` 同步到 fork 的 `dev`。Fork 移除了部分上游 CI 工作流，包括 PR 构建和部署、CLA、PR 标题检查及生产部署；不要在无意中恢复这些工作流。
- 当前 fork 基于使用 `matrix-js-sdk` 的 4.12.x。同步到使用 `neurone` 且支持多账号的上游 5.x 时，重点验证推送订阅与账号的对应关系、通知点击后的路由以及时间线事件定位；不要只以消除合并冲突为准。
- 查看 fork 从共同祖先以来的改动：`git diff upstream/dev...HEAD`；比较双方当前文件树：`git diff upstream/dev HEAD`。后者也包含上游后续改动，不能全算作 fork 特性。

## 发布与回退规则

- 发版前必须通过 `npm ci`、`npm run typecheck`、`npm run lint` 和 `npm run build`。构建通过不能替代类型检查。
- 涉及 Web Push 的发布，先在独立测试域使用测试账号接入现有 Sygnal 网关，验收通过后再小范围发布。
- 发布前准备可回退的前端产物，优先演练同一版本线的回退。只隐藏 Web Push 设置不会停止已注册的推送；要停止投递，必须清理受影响的 Web Push pusher，并验证结果。
- 涉及会话、设置等本地数据迁移时，不得假设覆盖部署旧版即可恢复。跨版本降级前须在隔离浏览器配置中验证；不能复用原有状态时，明确重新登录与重新订阅的步骤。
