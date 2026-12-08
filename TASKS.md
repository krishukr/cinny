# 迁移任务：将 Cinny Fork 适配到上游 5.0.1

目标：以新版上游的 SDK、账号、路由和时间线为基础，移植 [`AGENTS.md`](AGENTS.md) 中仍有差异的行为，尤其是 Sygnal Web Push。

**进度：**适配后的 Cinny v5.0.1 已通过 merge commit 合入本地 `dev`，包含 `upstream/dev` 至 `6c5deee2`。**Web Push 仍是 WIP，合并不等于通过验收或发布。** 沿用现有 Sygnal 网关、应用 ID 和 VAPID 公钥，无需另建网关。移植分支 `port/web-push-v5` 的主要提交：

- `01418ad2`：网关配置、后台通知预览和点击后回退到账号选择页。
- `b955316d`：按账号注册和关闭、旧订阅复用、Repair、Recreate、退出清理和 Reset All。
- `2ed424f1`：通知设置控件、页面底部的独立 Danger Zone 和旧版确认弹窗布局。
- `29d37960`：网关联调和操作步骤，见 [`docs/web-push.md`](docs/web-push.md)。
- `1160a418`：按收件账号精确跳转、同事件且同预览的后台通知合并，以及合并通知的账号选择。
- `3304bb54`：统一通知设置、Danger Zone 和失败提示的英文文案。
- `bec00545`：记录点击路由、通知合并和现网验收步骤。
- `717290b2`：恢复用户卡片的 `Last seen`、缺少本地状态时的查询和窗口焦点状态上报。
- `344596b0`：默认开启通知点击跳转，保留显式关闭选项。
- `f42623b9`：按原账号迁移旧桌面通知和房间头像设置，保留现有新版偏好。
- `642e4a61`：前后台通知双向去重、不等待另一条链路；恢复桌面正文、应用角标和按账号已读清理。
- `b5c793f0`：兼容旧 `/to/…` 和旧消息通知，单账号直达，多账号才选择。
- `c0901dcf`：在「添加已有房间」中显示直接所属空间。
- `0b5a8b00`：恢复 PWA 横竖屏支持和 SW 更新刷新提示。
- `a7407410`：移植 Sygnal 部署指南和 Compose 样例，不改现网配置。
- `f4204fc2`：保留 fork 的上游同步配置和工作流删减。
- `035553c2`：合入最新 `upstream/dev`，不恢复 fork 移除的 CI 和部署工作流。
- `d059dc88`：延续手机端不播放页面通知音、忽略本地 `.env` 的行为。

集成后的 `npm ci`、生产构建和 47 项自动测试通过，现有网关基础投递此前也已验证。现网收件人透传、真实系统通知、原地升级与多账号生命周期回归继续在 P2 跟踪；上游 17 条既有类型诊断仍需在发布前处理。

## 调研基线

- 调研时 Fork `dev` / `origin/dev`：`912095b7`（4.12.8）；移植基线：[`9383ed07` / v5.0.1](https://github.com/cinnyapp/cinny/releases/tag/v5.0.1)；共同祖先：`1e6412ed`。最终集成前重新 fetch，合入 `upstream/dev` 至 `6c5deee2`；相对移植基线新增 3 个 GitHub Actions 工作流变更提交。
- `git merge-tree --write-tree HEAD upstream/dev` 模拟直接合并，发现 **23 个冲突文件**：17 个内容冲突、6 个修改/删除冲突。`src/sw.ts`、配置类型和设置虽然能自动合并，但仍有跨账号、权限和运行时兼容问题。
- 已在独立临时目录验证原版上游，使用 `.node-version` 的 **Node 24.13.1**：`npm ci` 和 `npm run build` 通过，最终产物有 `dist/sw.js`；`npm run typecheck` 有 **17 条既有诊断**，包括已移除的 `useMatrixClient` 导入、`UploadContent` 的 `Blob` 无 `name` 等。迁移 PR 不得新增诊断；既有错误单独修复并在发版前使类型检查通过。不应把构建成功当作类型检查成功。

## P0：建立迁移分支与基线

- [x] 在基于上游 `9383ed07` 的独立 worktree 上按功能移植 Web Push 并拆分提交。用 `git diff upstream/dev...dev` 核对功能，不直接套用 diff，也不批量 cherry-pick fork 历史。
- [x] Web Push 移植沿用上游 `package.json`、锁文件、Node 24.13.1、TypeScript 6 和 `neurone@0.0.9`，未搬回 `matrix-js-sdk`、旧 Slate 或 fork 锁文件。
- [x] 已保留合并前 `dev` 的本地回退标签 `rollback/dev-4.12.8-pre-v5`（`40f28dd1`）。先在移植分支显式合入最新上游，再以验证过的移植结果解决冲突，用 merge commit 保留 `dev` 历史。
- [x] 移植分支保留 `.github/pull.yml` 的同步意图，沿用 fork 删掉的 8 个上游工作流，不恢复自动部署。上游新增的 SPDX 标头工作流仅手动触发，予以保留。
- [ ] 本次仅本地集成。向远端更新 `dev` 前确认自动同步不会再次引入冲突；构建检查和部署权限分开处理。

## P0：重做 Web Push 注册、账号隔离和旧数据迁移

- [x] 在 `config.json` 与 `useClientConfig.ts` 增加可选 `pushNotificationDetails`，保留上游其他配置。网关配置缺失、不完整或浏览器不支持相关 API 时，不开放 Web Push 注册，不影响其他通知设置。
- [x] 通过当前 `ct.requestAuthJSON` 调用 `neurone` 的 `getPushers` / `postPushersSet` 并检查结果。设置反映 homeserver 的注册状态，失败可重试；不将 token 交给 Service Worker 注册推送，也未移植旧 `togglePush` 消息。
- [x] 分离浏览器订阅和 Matrix pusher：本地登记按浏览器作用域及会话（homeserver、`userId`、`deviceId`）区分。用 `p256dh` 作 `pushkey`，提供 `endpoint`、`auth`，并使用 `append: true`。普通关闭只删除当前账号对应的 `app_id` / `pushkey`（`kind: null`），不取消浏览器共享订阅。
- [x] 用 pusher 的 `data.default_payload` 携带 `recipient`（完整 Matrix 用户 ID）。以 `(recipient, room_id, event_id)` 定位，页面只在 `userId` 唯一匹配已登录会话时自动跳转，不另建 UUID 映射。收件人缺失、账号已退出或匹配不唯一时回到选择页，不按 `sender`、房间或当前活动账号猜测。精确路由由 `pushNotificationDetails.clickRouting` 控制，默认开启；显式设为 `false` 则保留后台推送，但点击回到普通账号选择页。
- [x] 复用 4.12.x 的原浏览器订阅。服务端推送器仍匹配时无需重新开启；若旧版因应用在前台而临时删除推送器，仅为捕获到的原账号和设备补回，并要求旧版明确开启过推送、通知权限仍有效，且订阅地址、`p256dh` 和 VAPID 公钥均匹配。不弹授权、不创建新订阅，不把旧授权移给其他账号。
- [x] 迁移按用户设置：`roomAvatars → roomListShowAvatar`、`useInAppNotifications → showNotifications`。保留已存在的新值（含显式 `false`），补齐默认值。仅在识别出旧会话时迁移全局设置，先捕获该设备的 Web Push 授权；既有按账号存储的旧字段也可就地转换。不把 `usePushNotifications` 当作新版设置值。真实原地升级仍待验收。
- [x] 支持失效订阅 Repair，重建前确认，有其他本地账号时阻止替换现有共享订阅。新注册成功后再清理旧推送键，保留失败项供重试。退出时尝试清理当前账号在此浏览器的推送器，失败不阻止退出。
- [x] 通知设置的 System 区保留后台推送开关和 Repair；页面底部恢复独立 Danger Zone 卡片布局。Recreate 和 Reset All 均需确认；Reset All 仅清除当前账号的全部推送器（包括邮件和其他设备），并报告部分失败。真实账号回归见验收。
- [x] 统一应用内通知文案：设置使用 Background Notifications、Desktop Notifications 和 Email Notifications；Danger Zone 卡片和确认弹窗用同一标题，明确重置也影响邮件和其他设备；错误提示避免 `pusher` 等内部术语。合并通知的账号选择页使用 Open Notification。
- [x] 保持启用账号的 pusher 稳定注册，不在应用显隐时增删，不移植旧 `useAppVisibility` 的行为。
- [x] 在浏览器合并同一房间、同一事件、且预览一致的后台 Web Push；只更新仍在显示的通知。收件账号直接记录在 `Notification.data`，不另建映射；缺少事件坐标、预览不同或无法串行更新时保持独立。
- [x] 固定推送注册，页面与 SW 各自收到消息就处理，不探测窗口、不等待另一条链路。两边均按「收件账号 + 房间 ID + 事件 ID」去重：SW 先显示则页面不再弹窗或响铃；页面先显示则 SW 在同一通知标签静默更新。可见页面不一定先收到消息。
- [x] 恢复页面的 **Desktop Notifications** 正文：用当前账号的增量同步与 homeserver 通知列表匹配具体消息后，才显示发送者和文字并支持点击定位。只有计数时保留通用提醒，点击打开通知收件箱，不虚构事件 ID；有可用 Web Push 时，邀请和无法匹配的计数不再额外弹页面通知。页面已聚焦并查看消息所在房间时不另行提醒；提示音由 **Notification Sound** 单独控制。
- [x] 沿用旧版 `906afeeb` / `2d88dd04` 的可见通知规则：保留 Sygnal `events_only: true`，SW 对每次收到的推送都调用 `showNotification`，重复时更新同一标签，不用更新角标代替通知。缺少可靠标识时正常兜底，不按计数或文本猜测。页面和后台的加密通知均不显示正文。

## P0：在上游 Service Worker 上实现通知和账号路由

- [x] 保留上游媒体会话协议和 SW 构建设置；新增独立的 `push` / `notificationclick` 处理器并用 `event.waitUntil`。未带回旧全局会话缓存、推送日志、`setSession` / `togglePush` 或 `workbox-precaching`。
- [x] 后台通知支持普通消息纯文本、贴纸说明和邀请；加密消息不显示正文；未知事件、无效 JSON 或没有可预览的内容时回退为通用提示。点击数据只含通知类型和经验证的路由字段，不包含正文或凭据。注册不使用 `format: event_id_only`，并传入 `events_only: true`；收到仅含未读计数的 payload 时仍能回退为通用提示。
- [x] 点击缺少收件账号信息的通知时，打开或聚焦 Service Worker 作用域下的账号选择页，不猜收件账号。已用构建后的 SW 自动测试打开和聚焦分支；真实浏览器路由验收仍待覆盖。
- [x] 热启动只在目标账号的窗口执行跳转；冷启动通过短期、一次性的 IndexedDB 记录把目标交给账号选择页。选定已登录账号并通过 `ClientRoot` 的初始同步界面后，复用 `useRoomNavigate` 打开房间或事件，或打开邀请/通知收件箱。保留上游 `RoomTimeline`、`useJumpHandlers` 和 `ThreadTimeline` 的上下文加载，不搬回旧 SDK API。
- [x] 点击合并通知时只展示实际收到通知且仍登录的账号，剩一个则直接打开；没有匹配账号时回到普通选择页。
- [x] 只读兼容旧 `/to/<roomId>/<eventId>` 链接和留在系统通知中心的旧消息、贴纸及加密通知。仅一个已登录账号时直接进入该账号；多个时显式选择，不按最近使用账号或发送者猜测。选定后走新版房间和事件导航；关闭新推送的精确跳转也不影响旧入口。
- [x] 复用 `roomToNotificationsAtom` 的房间和线程计数更新站点级应用角标：只显示最近使用账号的未读通知数，不合计；归零时清除，浏览器不支持或拒绝时无副作用。
- [x] 同步完成后，原始房间和线程未读通知计数从有到无时，只清理该账号旧的消息通知。合并通知仅移除已读账号，静默保留其他收件人。不从静音后的界面计数判断已读；不清邀请、无法确认归属的旧通知或本轮同步以后出现的通知。

## P1：移植剩余差异

- [x] **房间 UI：**复用上游 `roomListShowAvatar`。仅在 `src/app/features/add-existing/AddExisting.tsx` 用 `roomToParentsAtom` 和 `getRoomName` 显示直接父空间列表；无法识别的父空间可回退到 ID，窄屏单行截断，不挤占房间名称。
- [x] **在线状态：**同步事件保存接收时间，用「接收时间 − 有效毫秒差」换算绝对时间；旧记录缺少接收时间时不猜。用户卡片保留上游状态文本，仅在非在线且时间有效时显示 `Last seen`。卡片缺少本地状态或只有旧缓存时通过 `getStatus` 补查，按 homeserver、账号、设备和目标用户隔离缓存；服务端拒绝查询时不伪造状态，成员列表不逐个请求。下一次 `/sync` 通过 `set_presence` 上报聚焦为 `online`、失焦为 `unavailable`，不覆盖自定义状态消息。
- [x] **PWA：**恢复 manifest 的 `orientation: "any"`，沿用上游 `<html>` 主题背景。维持上游 SW 的自动激活和媒体协议，仅在已有控制器被新 SW 替换后询问是否刷新；首次安装不提示，拒绝不刷新，沿用旧的免提示配置。
- [x] **Sygnal 部署文档：**新增 `docs/sygnal-setup.md` 和独立部署样例。核对样例 app ID、notify 路径和发布镜像 `matrixdotorg/sygnal:v0.17.0`；记录现有部署 VAPID 公钥比对方式，不读取或变更现网私钥。移除旧指南依赖的自建镜像方案；新样例没有 `COPY .env`，密钥只在运行时只读挂载。

## P2：联调与验收

### 待验收

- [ ] **Sygnal 收件人透传：**在隔离部署复用现有网关，用默认配置验证两个账号共用浏览器订阅时，新版 SW 能分别收到正确的 `recipient`。测试缺字段回退及 `clickRouting: false` 只关闭精确跳转、不停止投递。步骤见 [`docs/web-push.md`](docs/web-push.md)。
- [ ] **真实系统通知：**验证多账号合并、前后台两种到达顺序、静默更新、横幅和提示音，以及浏览器 `userVisibleOnly` 行为。确认用户先关闭通知时，晚到的推送可以重新显示。
- [ ] **浏览器、PWA 与通知路由：**在桌面 Chromium、Firefox、Android Chrome、iOS 主屏幕 PWA 验证支持与降级。覆盖前台、后台、完全关闭、窗口复用、初始同步、hash 路由及子目录部署；测试普通和加密消息、贴纸、邀请、主时间线、旧消息、线程和无权读取时的回退。已安装 PWA 验证横竖屏旋转、SW 更新提示和刷新前后媒体访问。
- [ ] **4.12.8 原地升级、5.0.1 全新安装：**分别验证旧推送器仍存在和被前台临时删除两种情况，均无需重新开启；未开启旧推送、已撤销权限、切换 VAPID 或进入其他账号时，不得自动注册。检查原会话、设备、加密历史、普通通知、邮件及认证媒体。验证旧 SW 更新后，真实留在系统通知中心的 4.12.8 消息通知和旧 `/to/…` 链接仍能打开。
- [ ] **两个账号与多标签页：**同 homeserver 和不同 homeserver 各测一次。A/B 推送互不覆盖，关闭或退出 A 后 B 仍能收；共享订阅存在时 Recreate 不得取消它。验收 A 前台不压掉 B 的后台推送、切换账号不误跳，A 的未读归零不误清 B 的通知。
- [ ] **应用角标与已读清理：**在支持角标的已安装 PWA 中验证最近使用账号、清零和多标签页。用另一设备读完房间和线程消息，确认电脑同步之后只清自己的旧消息通知；保留邀请、同步后收到的新提醒及合并通知里尚未读取的账号。
- [ ] **修复、重建和重置：**验证订阅丢失后 Repair 恢复、单账号可确认重建、订阅失效后仍可关闭，模拟旧推送器清理部分失败并重试。仅用测试账号验证 Reset All（包括邮件和其他设备）和退出清理失败时仍能退出。
- [ ] **在线状态：**用真实账号验证多账号切换时查询结果不串号，以及多标签页和移动端前后台切换后下一次 `/sync` 的状态；检查允许、拒绝和禁用 presence 的 homeserver 上，卡片提示与自定义状态消息是否符合预期。

### 发布前检查

- [ ] 按 [`AGENTS.md` 的发布与回退规则](AGENTS.md#发布与回退规则) 完成构建检查、隔离验收和小范围发布；发版前解决上游 17 条既有类型诊断。
- [ ] 按上述规则准备 5.x 回退产物，演练关闭 Web Push 和清理 pusher；若计划直接降回 4.12.8，验证旧会话与设置，必要时记录重新登录和订阅步骤。

### 已通过：自动检查（截至 `29d37960`）

- [x] 使用 Node 24.13.1 完成生产构建，`node --test tests/web-push*.test.mjs` 的 **14 项测试**通过。覆盖配置、旧订阅匹配、推送器增删、重建保护与失败保留、各类预览和构建后 SW 的点击回退。
- [x] 本轮改动的 ESLint、Prettier 和 `git diff --check` 通过。类型检查诊断与上游基线相同，仍有 17 条既有错误，不能视为已通过类型检查。

### 已通过：点击跳转与通知合并本地验证（截至 `bec00545`）

- [x] 生产构建和 **20 项** Web Push 自动测试通过，类型检查无新增诊断。构建后的 SW 模拟测试覆盖并发合并与不合并条件。隔离 Chromium 用模拟会话验证了冷启动、合并通知只列实际收件账号、只剩一个账号时自动打开，以及自定义 hash basename。系统通知显示与提示音、实际 Sygnal 透传和 Matrix 事件/线程定位仍待验收。

### 已通过：用户设置迁移本地验证（截至 `f42623b9`）

- [x] 生产构建和 **29 项**自动测试通过，类型检查无新增诊断。隔离 Chromium 使用真实构建、模拟 4.12.x 存储验证了旧设置只迁给原账号、保留新版显式 `false`、先捕获 Web Push opt-in，再清理旧全局设置，重新加载不会重复迁移。未连接真实 homeserver。

### 已通过：前后台通知、角标和已读清理本地验证（截至 `642e4a61`）

- [x] 生产构建和 **38 项**自动测试通过。SW 模拟覆盖两条链路的先后与并发、按账号隔离、重复推送静默更新，以及不探测窗口；另覆盖角标归属、房间和线程清零、合并通知仅移除已读账号。真实网关、PWA 角标、系统通知和浏览器 `userVisibleOnly` 的行为仍待验收。

### 已通过：旧通知入口本地验证

- [x] 生产构建及 **43 项**自动测试通过。隔离 Chromium 用模拟会话验证了 browser/hash 路由及子目录、单账号直达、多账号选择和无权访问房间时退到通知收件箱，并在新版 SW 中模拟点击旧通知，验证了通过一次性 IndexedDB 句柄交给账号选择页。真实系统通知的升级交接仍待验收。

### 已通过：在线状态自动检查（截至 `717290b2`）

- [x] 生产构建、`node --test tests/*.test.mjs` 的 **23 项测试**及本轮格式检查通过；ESLint 无新增问题，类型检查与修改前诊断一致。新增测试覆盖焦点状态映射、活动时间换算，以及缺失或无效时间的处理。

### 已通过：P1 本地验证（截至 `f4204fc2`）

- [x] 生产构建及 **46 项**测试通过，类型检查无新增诊断。隔离 Chromium 用模拟 Matrix 会话验证 Add Existing 的多父空间显示、同名房间和窄屏截断；用真实 SW 脚本更新验证首次安装无提示、替换时确认或拒绝刷新，以及媒体认证在刷新前后仍正常。核对 manifest 和 `<html>` 主题背景。
- [x] Sygnal 样例通过 `docker compose config --quiet`；确认官方镜像 tag 和配置入口。未运行样例容器，也未改动现有网关。

### 已通过：现有 Sygnal 网关手动联调

- [x] 浏览器能正常订阅，能收到后台 Web Push，并显示普通消息正文。
- [x] 贴纸通知的文字说明显示正常。最初漏发是接收方 homeserver 的推送规则未匹配 `m.sticker`；调整规则后复测通过，未改客户端渲染。此项不包含贴纸图片预览。

参考：[Matrix Pushers API](https://spec.matrix.org/latest/client-server-api/#post_matrixclientv3pushersset) · [Matrix Push Gateway API](https://spec.matrix.org/latest/push-gateway-api/) · [Matrix Presence / Sync](https://spec.matrix.org/latest/client-server-api/#presence) · [维护中的 Sygnal Web Push 实现](https://github.com/element-hq/sygnal/blob/main/sygnal/webpushpushkin.py)。
