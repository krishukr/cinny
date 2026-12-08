# Cinny 5 Web Push（第一阶段）

移植分支的 [`config.json`](../config.json) 默认沿用 Fork 的网关 `sygnal.krishu.moe`、应用 ID `moe.krishu.cinny.web` 和现有 VAPID 公钥。联调可共用此网关，建议使用测试账号和独立测试域名或浏览器配置，避免改动旧版客户端正在使用的订阅。配置网关不会为新用户自动注册；首次使用须手动开启并授权。

自托管可以替换 `pushNotificationDetails`：Sygnal 的 `apps:` 键必须与 `webPushAppID` 一致，其 VAPID 私钥需与配置中的公钥配对。不要将私钥写入 `config.json`。移除此配置只隐藏 Web Push 设置，不会删除 homeserver 上已注册的推送器。

1. 用 Node 24.13.1 运行 `npm ci`、`npm run build`、`node --test tests/*.test.mjs`。用 HTTPS 部署构建产物；本地开发可使用浏览器认可的 localhost 安全上下文。
2. 登录账号 A，在 Settings → Notifications → Background Notifications 中启用。浏览器通知权限和 homeserver 注册均成功后，开关才显示启用。
3. 用另一个账号发送普通消息、贴纸、加密消息和邀请，确认关闭应用后仍有通知。网关提供内容时，普通消息和贴纸显示发送者、房间名及纯文本正文；邀请显示邀请者与房间；加密消息不显示正文。无正文或缺少事件类型时回退到通用提示。在有有效 Web Push 配置的部署中，点击跳转默认开启；缺少收件账号等必要字段时仍回到账号选择页。
4. 同一浏览器登录账号 B（先测同 homeserver，再测不同 homeserver），分别启用 A 和 B，确认都能接收。仅关闭 A，验证 B 仍接收。账号的 homeserver pusher 被删除，但浏览器订阅不会被取消。
5. 若同时开启上游 Desktop Notifications，应用运行时可能收到重复通知；本阶段联调可关闭 Desktop Notifications 以单独验证 Web Push。前后台通知去重尚未实现。

## 点击通知：从 Web Push payload 定位（账号，房间，消息）

**状态：已实现，默认开启，待现网验收。** 有效的 Web Push 配置未填写 `clickRouting` 时也会开启。继续使用现有网关、应用 ID 和 VAPID 公钥，无需修改 Sygnal 配置。测试或回退时可显式设 `pushNotificationDetails.clickRouting: false`，让点击恢复到普通账号选择页，不停止 Web Push，也不会删除已写到旧 pusher 的 `recipient`。

对应关系是 **`(recipient, room_id, event_id)`**，其中 `recipient` 就是收件账号的完整 Matrix 用户 ID（MXID，如 `@alice:example.org`）：账号来自接收推送的 pusher，房间和消息来自触发推送的 Matrix 事件。三者不一定都能取得；只在已确认的范围内导航，不用发送者、当前标签页或最近打开的房间补空缺。

### 传输格式 v1：固定收件账号，动态事件坐标

1. **客户端 → homeserver（注册时）：**当前会话调用 `POST /_matrix/client/v3/pushers/set`，保留 `append: true`、`pushkey: p256dh` 以及现有 `data.url`、`endpoint`、`auth`、`events_only: true`。只给 `data` 增加以下 `default_payload`，`recipient` 直接取当前已认证会话的 `userId`。网关因此可见收件 MXID；不额外传设备 ID 或访问凭据，不把 MXID 写入诊断日志：

   ```json
   {
     "default_payload": {
       "moe.krishu.cinny.route": { "v": 1, "recipient": "@alice:example.org" }
     }
   }
   ```

2. **homeserver → Sygnal（每次通知）：**[Matrix Push Gateway API](https://spec.matrix.org/latest/push-gateway-api/#post_matrixpushv1notify) 的 `notification` 提供事件数据，`notification.devices[].data` 来自各自的 pusher。`sender` 是发送者，`user_is_target` 是布尔值，都不是收件账号 ID。多个账号可共用浏览器订阅，故 `endpoint`、`pushkey`、`app_id` 也不能区分它们。
3. **Sygnal → SW（浏览器解密后）：**[上游 WebpushPushkin 的 `_build_payload`](https://github.com/element-hq/sygnal/blob/main/sygnal/webpushpushkin.py) 先把**本设备**的 `default_payload` 合到顶层，再从通知填入 `room_id`、`event_id`、`type` 等字段；不是把整个 `/notify` 请求发给浏览器。自定义键使用命名空间，避免和标准字段冲突。以下是**预期样例，不是现网抓包**：

   ```json
   {
     "moe.krishu.cinny.route": { "v": 1, "recipient": "@alice:example.org" },
     "room_id": "!garden:example.org",
     "event_id": "$ev42",
     "type": "m.room.message",
     "sender_display_name": "Ada",
     "room_name": "Garden",
     "content": { "msgtype": "m.text", "body": "明天见" }
   }
   ```

   `room_id` 和 `event_id` 必须是有效的 Matrix 房间 ID 和事件 ID，作为不透明字符串使用，不解析其中的域名来找账号。`type`、`membership`、`content`、显示名和计数都是可选字段，不参与三元组标识。示例的目标就是 `(@alice:example.org, !garden:example.org, $ev42)`。若同一浏览器的 Bob 也收到同一事件，他的三元组只有第一项不同（`@bob:example.org`）。两次投递仍分别归属 A、B，仅在浏览器显示时按下面的规则合并。

### 账号匹配与旧订阅迁移

- `recipient` 标识**账号**，不标识某一次登录，也不是访问授权。不生成 UUID，不维护额外的账号映射表。点击时由页面用完整 MXID 精确匹配现有登录会话的 `userId`（含服务器名，不按昵称匹配）；仅有一个匹配时才自动进入。账号已退出或有多个匹配会话则回到选择页。同一账号退出后重新登录，旧通知仍可定位到该账号，但只能访问新会话有权读取的事件。
- **原地升级不要求用户重开推送。** 对已确认启用、与当前订阅匹配但缺 `recipient` 的旧 pusher，在原账号下以相同 `app_id` / `pushkey` 更新 `data`，保留其余设置及 `append: true`，不取消订阅、不弹授权。若旧版前台临时移除了 pusher，仅沿用前文的严格恢复条件。更新失败或旧通知没有 `recipient` 时，仍可展示预览，点击回到选择页。

### 同一条消息只显示一条通知

仅合并**有明确收件账号、房间 ID、事件 ID，且最终显示的标题和正文完全一致**的 Web Push。第一份立即显示；后续推送沿用从上述字段生成的 `tag`，更新仍在显示的通知，不再请求提示音。正文末尾只加「N 个账号收到」，不在锁屏显示账号名。正文不同（例如一个账号只有通用提示）、事件 ID 缺失，或浏览器无法用 Web Locks 串行读写时，各自显示。手动划掉后不会保留去重记录，之后收到的推送仍正常显示。

收件账号列表直接保存在通知的 `Notification.data`，不建立账号映射表，也不改 Sygnal 的传输格式。新通知使用本地格式 v2；点击仍兼容以前只有 `recipient` 的 v1 通知：

```json
{
  "type": "cinny-web-push",
  "v": 2,
  "recipients": ["@alice:example.org", "@bob:example.org"],
  "roomId": "!garden:example.org",
  "eventId": "$ev42"
}
```

### 从三元组到点击行为

SW 只接受已知版本、格式正确的 `recipient` 和允许的 Matrix 字段；非法 ID 按缺失处理，绝不执行 payload 提供的 URL。预览与路由分开：沿用现有普通消息/贴纸纯文本、邀请提示和加密通用提示；加密事件即使夹带 `content.body` 也不展示。`Notification.data` 只保存上述白名单路由字段（缺失字段省略），不保存原 payload、正文、密文、显示名或凭据。

| 点击时能确认的目标                                | 行为                                                                                                                                                                                                                                                  |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 缺少或无效的 MXID、未知版本或没有匹配的已登录会话 | 回到账号选择页；不拿候选房间/事件去其他账号中试找。                                                                                                                                                                                                   |
| 多个收件账号仍登录                                | 只展示这些账号供选择，不按活跃账号自动决定；点击选定账号后打开对应消息。                                                                                                                                                                              |
| 已知账号，仅有计数或无有效房间 ID                 | 打开该账号的通知收件箱，不虚构房间或事件 ID。上游 Sygnal 的 `events_only: true` 通常会过滤没有 `event_id` 的通知，不能依赖这种推送更新角标。                                                                                                          |
| 已知账号，事件是发给本人的邀请                    | 打开该账号邀请收件箱，按 `room_id` 匹配仍存在的邀请。用账号本地邀请状态核实，不把房间内任意 `membership: invite` 当成本人被邀请。                                                                                                                     |
| 已知账号及房间，没有有效事件 ID                   | 房间对该账号可访问则打开房间；已退出或不可达则打开该账号收件箱。                                                                                                                                                                                      |
| 完整三元组（含贴纸、加密事件）                    | 在目标会话加载该房间的事件上下文，用 `useRoomNavigate().navigateRoom(roomId, eventId, { replace: true })` 定位。若同步/解密确认是线程回复，进入该线程并定位回复，仍以回复自身的 `event_id` 为消息键。事件不可达则退到可访问房间，再退到该账号收件箱。 |

单一收件账号的热启动用 `postMessage` 探测窗口，只有当前会话匹配的窗口才收到房间和事件 ID。冷启动或多收件账号点击则在 IndexedDB 暂存目标（有效期 5 分钟），从 SW scope 打开带一次性 `cinny-push` 句柄的应用入口；页面读取后删除记录并移除 URL 中的句柄。URL 不含 MXID、房间 ID 或事件 ID。这个句柄只用于交接一次点击，不是收件人代号，也不需要维护账号映射表。等初始同步界面结束后，在目标会话中核对邀请/加入状态，再定位事件；查询失败或超时走上述回退。最终页面路径交给上游 router/pathUtils，hash 和子目录部署仍需真机回归。这里只合并后台 Web Push 的显示；应用内桌面通知与 Web Push 的去重仍未实现。

### 已完成的本地验证

- 生产构建和 20 项 Web Push 自动测试通过。其中构建后的 SW 模拟测试覆盖同一事件并发合并、不同预览/事件不合并、通知关闭后再次投递，以及点击不擅自选择收件账号。
- 隔离 Chromium 用模拟会话验证冷启动只列出实际收件账号、选择后进入正确会话、只剩一个收件账号时自动打开。未用系统通知 UI 或真实 Sygnal 验收合并与事件跳转。

### 上线前验证门槛

- 在隔离部署用默认配置联调（无需手动开启 `clickRouting`），用现有 Sygnal、测试账号 A/B 和同一浏览器订阅注册，先查各自的 `/pushers` 确认 `recipient` 等于各自的完整 MXID，再用同一房间、同一事件分别触发两份通知。**必要证据是 SW 实收**各自正确的 MXID 及相同 `room_id` / `event_id`；仅见到注册回包或 `/notify` 日志不算透传成功。同/不同 homeserver 各测一次，记录脱敏结果，不记录完整 payload、订阅地址或密钥。若部署的网关丢弃 `recipient`，点击应回到选择页；如发现透传异常或串号，设 `clickRouting: false` 暂停精确跳转并排查。
- 验证 A/B 同一事件且预览一致时只显示一条，第二份不响铃；预览不一致时各自显示，划掉后重新投递仍显示新通知。点击合并通知时只列实际已登录收件账号；单收件人 A 的旧通知在退出 A 后绝不进入 B。用无 `recipient` 的老推送、未知版本、无效 JSON、缺房间/事件、计数、邀请、加密和线程回复覆盖降级。覆盖前台/关闭应用、多标签页、启动同步、PWA、hash/子目录，以及不重新授权的原地升级。这些是**待验收项**，不属于下面已通过的基础投递联调。

## 手动联调记录

使用现有 Sygnal 网关，订阅、后台通知接收、普通消息正文和贴纸文字说明均已验证通过。

贴纸最初没有通知，是接收方 homeserver 的推送规则未匹配明文 `m.sticker`。调整规则后复测通过，不需更改客户端。如果文字消息能收到而贴纸没有通知，先检查接收方的推送规则和房间通知设置，再到 Sygnal 日志按事件 ID 确认是否收到 `/notify`。聊天时间线中的原始事件不能证明 homeserver 已转发推送。通知只显示贴纸文字说明，不显示贴纸图片。

## 订阅、修复与关闭

- **关闭后台推送：**仅删除当前账号在此浏览器登记的 Web Push 推送器；即使浏览器订阅已失效，也可清理已记录的旧推送键。不取消共享的浏览器订阅。
- **Repair：**浏览器订阅消失时，创建订阅并重新绑定当前账号；可用的共享订阅直接复用。若仍存在过期或使用旧 VAPID 公钥的订阅，要使用 Recreate。服务端推送器被删除后不会静默注册回来；可在设置中确认修复。
- **Recreate：**确认后才可替换浏览器订阅。有其他本地账号时，不取消仍存在的共享订阅；可先尝试 Repair。先确认新推送器注册成功，再删除旧推送键；部分失败会保留失败项，可重试。
- **Reset All：**确认后清除当前账号在 homeserver 上的全部推送器，包括邮件和其他设备；不动其他 Matrix 账号，不取消浏览器订阅。如果部分失败，会提示失败数量，再次重置会读取仍存在的推送器。
- **退出账号：**在撤销会话前尝试清除当前账号、当前浏览器的 Web Push 推送器，不移除邮件或其他设备。失败不阻止退出；仅这个账号的本地推送记录会被清除。

新流程尚需在真实 homeserver 手动复测：确认 A/B 共用订阅时关 A 不影响 B；检测已丢失的浏览器订阅后用 Repair 恢复；有 B 的时候 Recreate 不得取消订阅；退出 A 后 B 仍能收；仅用测试账号验证 Reset All（包含邮件和其他设备）及模拟部分失败。

## 4.12.x 原地升级

- 只在识别出旧版单账号会话时把全局 `settings` 并入该账号的设置。`useInAppNotifications` 对应 **Desktop Notifications**（`showNotifications`），`roomAvatars` 对应 `roomListShowAvatar`；已有的新字段优先，包括显式关闭。其他同名偏好（例如提示音）保留，缺项采用上游默认值。旧全局记录在成功保存后移除；没有可确认的旧账号时，不把它分配给第一个打开的账号。已由早期 5.x 写入账号记录的旧字段也会就地转换。
- 旧 `usePushNotifications` 不作为新版设置存储。迁移旧会话时先为原设备记录旧 opt-in、订阅地址和 `p256dh`，再迁移普通设置；不会用桌面通知开关推断 Web Push 已启用。
- 同一浏览器和站点升级：如果当前账号在 homeserver 上的推送器仍与浏览器订阅一致，新版直接沿用，无需重新开启。
- 如果旧版在前台临时移除了推送器，新版进入原账号时会尝试补回。它只使用旧版明确开启过推送的账号，并要求浏览器通知权限、订阅地址、订阅公钥和 VAPID 公钥仍匹配。此过程不弹授权、不创建新的浏览器订阅。
- 本地的自动测试及隔离 Chromium 模拟存储已验证设置只迁给旧账号、保留已有新值并可重复加载。真实 4.12.x 原地升级仍待验收：验证已有推送器和旧版前台临时移除推送器两种情况。再测试未开启过推送的旧账号、已撤销浏览器权限、已切换 VAPID 及进入另一个账号时不触发自动注册。迁移成功后关闭并重新加载，确认不会重新注册。

已有订阅若使用不同 VAPID 公钥，不会被静默替换；同域升级联调请用独立浏览器配置，避免影响在用的订阅。
