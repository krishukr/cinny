# 迁移任务：将 Cinny Fork 适配到上游 5.0.1

目标：以新版上游的 SDK、账号、路由和时间线为基础，移植 [`AGENTS.md`](AGENTS.md) 中仍有差异的行为，尤其是 Sygnal Web Push。

**进度：**已在 `port/web-push-v5` 的独立 worktree（`../cinny-web-push-v5`）开始第一阶段：可选网关配置、按账号注册/关闭推送、Service Worker 接收和账号选择页回退。移植分支已沿用现有 Fork 的 Sygnal 网关、应用 ID 和 VAPID 公钥，不需要新部署网关；联调仍用测试账号及独立测试域名或浏览器配置。已支持原账号直接沿用匹配的旧推送订阅；若旧版在前台临时删除注册，会在旧授权和订阅仍匹配时自动补回。已恢复后台 Web Push 的普通消息、贴纸和邀请预览；加密消息继续使用通用提示。现有 Sygnal 网关的基础手动联调已通过（见下方验收记录）。已实现订阅失效后的修复、单账号下安全重建、仅关闭当前浏览器的推送、退出清理和清除当前账号的全部推送器；新增生命周期场景待真实账号联调。应用内桌面通知正文、其余旧设置迁移、精确跳转及去重仍待完成；当前 `dev` 不包含这些代码。

## 调研基线

- Fork `dev` / `origin/dev`：`912095b7`（4.12.8）；最新 `upstream/dev`：[`9383ed07` / v5.0.1](https://github.com/cinnyapp/cinny/releases/tag/v5.0.1)；共同祖先：`1e6412ed`。重新开工时先 fetch 并确认这些引用是否仍适用。
- `git merge-tree --write-tree HEAD upstream/dev` 模拟直接合并，发现 **23 个冲突文件**：17 个内容冲突、6 个修改/删除冲突。`src/sw.ts`、配置类型和设置虽然能自动合并，但仍有跨账号、权限和运行时兼容问题。
- 已在独立临时目录验证原版上游，使用 `.node-version` 的 **Node 24.13.1**：`npm ci` 和 `npm run build` 通过，最终产物有 `dist/sw.js`；`npm run typecheck` 有 **17 条既有诊断**，包括已移除的 `useMatrixClient` 导入、`UploadContent` 的 `Blob` 无 `name` 等。迁移 PR 不得新增诊断；既有错误单独修复并在发版前使类型检查通过。不应把构建成功当作类型检查成功。

## P0：建立迁移分支与基线

- [ ] 保留现有 `dev`，创建回退引用；先在基于上游 `9383ed07` 的独立 worktree 上按功能重做补丁，不批量 cherry-pick fork 的历史提交。`git diff upstream/dev...dev` 用作功能清单，不直接套用 diff。若最终通过 PR 向 `dev` 保留连续历史，在集成分支上做一次显式上游合并，以验证过的移植结果解决冲突；不要 force-push `dev`。
- [ ] 采用上游 `package.json`、锁文件、Node 24.13.1、TypeScript 6 和 `neurone@0.0.9`；只为确实需要的功能补依赖，不搬回 `matrix-js-sdk`、旧 Slate 或整份 fork 锁文件。拆分提交：基线/配置 → 推送订阅与迁移 → SW/路由 → UI 与在线状态。
- [ ] 保留 `.github/pull.yml` 的同步意图，迁移期间评估是否暂停自动同步；保留 fork 现有的 CI 删减，不自动启用上游部署。构建检查和部署权限分开处理。

## P0：重做 Web Push 注册、账号隔离和旧数据迁移

- [ ] 在 `config.json` 与 `useClientConfig.ts` 增加可选 `pushNotificationDetails`，保留上游其他配置。缺少网关 URL、VAPID 公钥、应用 ID 或浏览器不支持相关 API 时，只禁用 Web Push，不影响应用内通知或邮件。
- [ ] 参考上游 `src/app/features/settings/notifications/SystemNotification.tsx` 和 `src/app/hooks/useEmailNotifications.ts`：用 `useClient()` 取得当前 `ct`，通过 `ct.requestAuthJSON` 调用 `neurone/lib/api/matrix/client/v3/pushers` 的 `getPushers` / `postPushersSet`，用 `parseMatrixResp` 检查结果。不要移植旧 `togglePush` Service Worker 消息或把 token 交给它注册推送；仅在 homeserver 确认后更新设置，并显示可重试错误。
- [ ] 将浏览器订阅和账号的 Matrix pusher 分开：每个 Service Worker 注册最多只有一个当前 PushManager 订阅；应用登记按会话（homeserver、`userId`、`deviceId`）区分。Sygnal Web Push 用 `p256dh` 作为 `pushkey`，`data` 至少提供 `endpoint` 和 `auth`。多账号共用同一订阅时，注册使用 `append: true`；按 Matrix 规范，旧代码的 `append: false` 可能删除同 homeserver 上其他账号的同键 pusher。普通关闭只删当前账号对应的 `app_id` / `pushkey`（`kind: null`），不取消其他账号依赖的浏览器订阅。
- [ ] 先在测试 Sygnal 验证实际 payload，再定账号路由。Matrix Push Gateway 请求没有保证提供收件账号；不要拿 `sender`、房间 ID 或当前活动账号猜收件人。维护中的 Sygnal Web Push 实现支持通过 `data.default_payload` 合入自定义字段，优先验证使用每会话不透明标识并在浏览器本地映射到账号。上游 SW 无法读取页面的 `localStorage`；如果 SW 需要读取映射，用同源 IndexedDB，不存 token。无法可靠识别时引导用户选账号或打开通用入口，不在错误账号里定位事件。
- [ ] 在 `src/app/state/settings.ts` 的按用户存储迁移中保留已存在的新值、补齐新默认值：`roomAvatars → roomListShowAvatar`，`useInAppNotifications → showNotifications`（没有旧 fork 字段时保留原 `showNotifications`，包括显式 `false`）。旧 `usePushNotifications` 和全局 `webPushSubscription` 只可归属给确认的 4.12.x 原账号；验证浏览器真实订阅与 homeserver pusher 后才认定启用。无法确认则要求该账号重新授权/注册，不沿用到后来选中的账号。迁移须可重复执行、不中途丢设置。
- [x] 实现失效订阅、重建与退出流程：支持 Repair；有多个本地账号时阻止替换现有共享订阅。新推送器注册成功后清理旧推送键，保留失败项供重试；退出仅尝试清理当前账号的本浏览器推送器。另有「重置当前账号的全部推送器」，明确会影响邮件和其他设备并报告部分失败。真实账号回归见验收。
- [ ] 不把旧 `useAppVisibility` 的每次显隐增删 pusher 搬回来；它在多标签页和切后台时有竞态。优先让已启用 Web Push 的账号使用稳定注册，统一通知去重和前后台显示策略。以账号及事件 ID 做匹配，计数回退不应伪造事件 ID；验证 `userVisibleOnly` 下浏览器不会因为静默处理而产生兜底通知。先实现「不重复、不丢后台消息」，再恢复仅在合适前台场景显示正文/播放声音。

## P0：在上游 Service Worker 上实现通知和账号路由

- [ ] 保留 `src/sw.ts` 与 `src/app/hooks/sw/useSessionRequest.ts` 的上游媒体会话协议（按请求来源和页面获取凭据）。新增独立的 `push` / `notificationclick` 处理器并用 `event.waitUntil`；不要带回 fork 的全局会话缓存、推送数据日志或旧的 `setSession` / `togglePush` 消息处理。复用上游构建设置：`vite.config.js` 当前不注入 precache 清单，不要为了推送引入旧 `workbox-precaching`。
- [ ] 对测试 Sygnal 的实际 payload 写用例：普通消息、贴纸、加密提示、邀请、缺字段和无效 JSON。加密推送只展示通用提示；通知 data、点击 URL 和日志不带正文或凭据。不要默认启用 `format: event_id_only` 后仍依赖 `type`/`content`；明确 `events_only` 是否过滤仅含未读计数的更新。
- [ ] 复用 `src/app/pages/AccountSelector.tsx` 与 `pathUtils.ts` 的账号选择和 base/hash URL 处理。通知点击先确定账号，再用 `useRoomNavigate().navigateRoom(roomId, eventId, { replace: true })` 或邀请收件箱路线。热启动优先复用正确账号的窗口；冷启动保留待处理跳转，等账号路由、`ClientRoot` 的 `InitialSyncSplashScreen` 和房间信息就绪。处理账号切换默认回首页覆盖跳转的问题。旧 `/to/…` 通知可保留兼容入口，不沿用 `window.history.pushState('/', …)` 的根路径假设（也不应以实际存在父空间或 DM 为就绪条件）。
- [ ] 保留上游 `RoomTimeline`、`useJumpHandlers` 和 `Timeline` / `ThreadTimeline` 的上下文加载：不搬回 `roomInitialSync`，不恢复已删除的 `useRoomEventReaders.ts`。测试主时间线、线程、较旧事件以及房间已退出/事件不可达时的收件箱回退；禁止无限等待。
- [ ] 复用上游 `ClientNonUIFeatures.tsx` 的 `roomToNotificationsAtom` / 线程计数和 `tryNotify`。上游当前消息提醒只有汇总计数，精确正文和事件跳转需要从同步/时间线验证可用的事件级来源；没有可靠匹配时保留通用提醒和收件箱。角标 API 做存在性和 Promise 错误处理；未读清零只关闭对应账号的通知，不能从一个标签页清掉其他账号的通知。定义源级应用角标采用活跃账号还是多账号合计，不影响账号级通知清理。

## P1：移植剩余差异

- [ ] **房间 UI：**上游 `roomListShowAvatar` 已覆盖首页、空间、搜索、添加已有房间和共同房间，直接复用。仅在 `src/app/features/add-existing/AddExisting.tsx` 用 `roomToParentsAtom` 和 `getRoomName` 显示直接父空间名称，处理多个父空间、未知名称和窄屏截断。
- [ ] **在线状态：**上游 `useUserPresence` 读取 `ct.storage.presence`，当前将 `last_active_ago` 直接赋给 `lastActiveTs`。在 `src/client/syncWriter/utils.ts` 接收事件时用「接收时间 − 有效毫秒差」生成绝对时间，旧记录缺少接收时间时不要猜。用户资料保留上游状态文本，仅在非在线且时间有效时显示「最后在线」。缺数据时可通过 `neurone/lib/api/matrix/client/v3/presence` 的 `getStatus` 请求一次，按账号去重，针对 403/404 或关闭 presence 的服务器隐藏。聚焦/失焦更新优先评估在 `src/client/sync.ts` 给 `getSync` 传 `set_presence`，避免只调用 `putStatus` 却被后续默认在线的 sync 覆盖；测试多窗口和移动端可见性。
- [ ] **PWA 与部署：**保留 manifest 的 `orientation: "any"`；核对上游主题背景能否替代 fork 的 body 样式。上游 SW 安装时立即 `skipWaiting()`，不能直接照搬旧的等待 worker 切换提示；若保留刷新提示，需验证页面和 SW 的版本交接。保留 Sygnal 部署文档并核对样例应用 ID、网关 URL、镜像版本和 VAPID 公私钥配对；示例与部署区分，私钥及 `.env` 不进入镜像或 Git（检查 `docs/Dockerfile` 的 `COPY .env`）。

## 验收与上线

### 已通过：现有 Sygnal 网关手动联调

- [x] 浏览器能正常订阅，能收到后台 Web Push，并显示普通消息正文。
- [x] 贴纸通知的文字说明显示正常。最初漏发是接收方 homeserver 的推送规则未匹配 `m.sticker`；调整规则后复测通过，未改客户端渲染。此项不包含贴纸图片预览。

### 待覆盖的验收场景

- **4.12.8 原地升级、5.0.1 全新安装：**原会话、设备和已加密历史可用；设置不误分配给其他账号；缺失配置或拒绝权限不影响普通通知、邮件、已认证媒体。
- **两个账号与多标签页：**同 homeserver 和不同 homeserver 各测一次。A/B 推送互不覆盖；A 前台不压掉 B 的后台推送；关 A 后 B 仍收到；切换账号及未读清零不误跳、不误清；重建或退出的影响符合 UI 提示。
- **浏览器、PWA 与通知路由：**桌面 Chromium、Firefox、Android Chrome、iOS 主屏幕 PWA 至少验证支持与降级。覆盖前台、后台、完全关闭、初始同步、hash 路由及子目录部署；测试普通和加密消息、贴纸、邀请、线程、重复通知及缺失字段。
- **升级、发布与回退：**`npm ci`、`npm run typecheck`、`npm run lint`、`npm run build` 达标；测试已安装旧 SW 的更新和媒体认证，先在独立测试域用测试账号接现有 Sygnal 网关，再小范围发布。

- [ ] 在发版前演练同一 5.x 版本线关闭 Web Push 和清理 pusher 的回退路径（只隐藏开关不会停止已注册 pusher），并准备可回退的前端产物。上游会迁移旧会话/设置键，不能假设覆盖部署 4.12.8 就能还原原会话；直接降级前必须在隔离浏览器配置中验证，或明确重新登录与重新订阅步骤。

参考：[Matrix Pushers API](https://spec.matrix.org/latest/client-server-api/#post_matrixclientv3pushersset) · [Matrix Push Gateway API](https://spec.matrix.org/latest/push-gateway-api/) · [Matrix Presence / Sync](https://spec.matrix.org/latest/client-server-api/#presence) · [维护中的 Sygnal Web Push 实现](https://github.com/element-hq/sygnal/blob/main/sygnal/webpushpushkin.py)。
