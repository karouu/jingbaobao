# 京保保Lite 架构

京保保Lite 只包含京豆签到和最近订单价保。四个运行环境通过消息协作，离屏文档统一管理任务结果和持久化，弹窗只读取快照并发送操作请求。

## 运行入口与模块所有权

四个入口由 Webpack 分别打包，不依赖共享的全局变量。业务工厂显式接收存储、消息客户端、时钟、定时器或 DOM，模块导入本身不创建数据库或注册监听器。

| 入口 / 模块 | 所有权 | 不应承担 |
| --- | --- | --- |
| `service_worker.js` → `worker/create-worker.js` | Chrome 事件、授权、闹钟、标签页和窗口、通知、离屏连接 | 余额算法、数据库查询、Vue 状态 |
| `background.js` → `background/create-background.js` | 离屏依赖组装、启动屏障、业务路由 | 京东 DOM 选择器、直接调用特权 Chrome API |
| `services/` | 任务运行和结果确认、余额记录、价格查询、通知与快照协调 | 全局 Chrome 对象、Vue 组件 |
| `storage/` | Dexie schema、订单和消息的事务仓储 | 消息广播、通知和窗口生命周期 |
| `platform/` | 设置序列化、统一消息客户端 | 具体任务和页面选择器 |
| `domain/`、`shared/`、`tasks.js` | 余额/订单规则、协议、运行策略、任务定义 | DOM 操作、持久化副作用 |
| `content_script.js` → `content/` | 京东页面读取、签到步骤、订单采集与申请控件 | 扩展设置、Chrome 闹钟或窗口 API |
| `popup.js` → `App.vue`、`popup/` | 用户意图、可释放的状态控制器、展示模型 | 页面自动化、直接写数据库 |
| 三个展示组件 | 状态卡、签到记录、最近订单的 props/emits | 消息客户端、存储和任务执行 |

`src/package.json` 将源码限定为 ESM，所有相对导入使用明确扩展名；根目录和 `webpack.config.js` 保持 CommonJS。无需新增运行时依赖。

## 数据与消息流

```text
Chrome alarm / Popup intent
        ↓
Worker: verify caller → Offscreen: route → TaskRunner
        ↑                                  ↓
        └──── OPEN_TASK ←───────────────────┘
                ↓
        managed JD page + runToken
                ↓
        Content: DOM workflow → Worker → Offscreen services
                                                 ↓
                                      repositories / settings
                                                 ↓
                                      ordered snapshots + events
                                                 ↓
                                      Popup controller → views
```

### 消息边界

- `shared/protocol.js` 定义公开动作、广播、离屏内部命令与 Worker 请求。`worker/authorization.js` 区分弹窗、京豆页、订单中心、价保页、商品子框架和离屏文档。新动作必须显式授权。
- `worker/forwarding.js` 使用 Chrome 提供的 URL、标签页、框架和文档标识，覆盖来信中的来源信息，移除 `internal`。只有 Worker 可以调用离屏内部命令。页面无权直接读写任意设置。
- `platform/runtime.js` 的普通消息限时 10 秒，任务调用限时 5 分钟。UI 操作使用显式错误；页面的可选查询可返回空值。**通信失败不等于没有历史申请。**

### 任务如何完成

1. `tasks.js` 定义任务、页面和每日时间，`shared/policy.js` 集中管理超时、重试与保留期。Worker 冷启动或升级只补缺失的每日闹钟；触发后只重排对应任务。
2. `services/task-runner.js` 合并重叠请求。`services/task-runs.js` 分配递增的 `runToken`，限制自动任务每日一次；手动任务可以重试。只有同一任务当前未结束的运行能接收结果。
3. `worker/task-pages.js` 创建任务标签页。离屏的 `services/task-pages-registry.js` 持久登记标签页和运行标识，Worker 内存仅作缓存。`worker/task-handshake.js` 负责顶层页面启动、重连、超时诊断。签到启动最多 60 秒，每个握手最多 2 秒；启动后另有 180 秒等待结果，换页不延长等待。
4. 页面结果、Worker 异常、验证闹钟都进入同一个结果写入流程。写入期间重复提交共享首次写入，失败后允许重试，成功后只重发回执。过期结果不写入，也不唤醒其他任务。普通价保浏览不确认定时任务。
5. 签到的核验和回收闹钟分别在 5 和 6 分钟后触发。回收时按运行标识撤销登记，核对当前地址、待跳转地址和标签页归属；只关闭匹配的标签页，不关闭整个窗口。

### 京豆签到

- 只有托管页面能启动签到。换页后先从后台获得同一运行标识，不能仅凭会话缓存恢复。`content/bean-checkin/confirmation.js` 保存点击前余额、尝试次数和阶段期限。
- `page.js` 读取可见的稳定整数余额，排除抵现金额、奖励文案和隐藏元素。聚焦后再核对按钮、已签到标志和余额。页面已经签到时只刷新余额；否则点击后重开页面，第二次余额严格增加才确认本次点击成功。
- 首屏和确认阶段各限 60 秒。连续 15 秒没有余额，每阶段最多恢复重开一次，不重置原期限。到期最多补一次 1 秒稳定复查。`result-reporter.js` 只确定一次结果，限时重发相同内容。
- `services/bean-checkin.js` 先提交每日记录，再更新余额和摘要；历史列表刷新、失败通知不阻塞回执。成功不发 Chrome 通知。每日获取值是今日余额减昨日余额，缺昨日值显示 `--`；累计只计算相邻日期之差。

### 订单和价保

- `content/orders/readers.js` 负责页面选择器，`content/orders.js` 编排订单采集，`storage/repositories.js` 用事务合并商品与价保日志。
- `services/price-lookup.js` 为同一 SKU 共享一个商品子框架，最多并发 4 个，每个限时 60 秒。响应必须匹配商品、请求标识和页面来源；按请求方的文档标识投递，避免新页面误收旧价。`worker/network-rules.js` 仅为扩展发起的京东商品子框架安装规则。
- `content/orders/applications.js` 查询历史申请，再核对仍连接、可点击、订单价和 SKU 未变的按钮。查询失败停止提交；页面内记住已提交价，防止回执丢失后再次提交。`domain/orders.js` 按分比较价差，避免浮点误差。

### 快照和弹窗

- 后台只有迁移是启动前置条件。订单和签到快照分别排队发布，初始缓存读取不阻塞其他任务。`popup/snapshot-channel.js` 分别判断两类响应是否已被广播取代，销毁后忽略迟到消息。
- 每日记录 ID 会复用。删除时仓储在同一事务中比较 ID、时间戳和运行标识，再删除原记录；替换后的记录和余额快照均保留。

## 持久化兼容约束

| 数据 | 位置 / 约束 |
| --- | --- |
| 订单、签到通知 | Dexie 数据库 `orders`，沿用现有 v1–v4 schema；读取保留期分别为 45 / 30 天 |
| 日余额快照 | `jjb_bean_balance_history`，90 天窗口，算法不变 |
| 签到摘要、UI 缓存 | `jjb_checkin_bean`、`jjb_messages`、`jjb_orders` |
| 商品当前价 | `skuPriceList`，与现有商品展示兼容 |
| 登录、角标、价保去重 | `jjb_login-state_pc`、`unreadCount`、`last_apply_price:*` |
| 每日限制与任务时间 | 现有 `task-attempted-at:*`、`task-started-at:*`、`job*_lasttime` |
| 运行台账 | `task-result-run:*`、`task-result-state:*`、`lite_task_pages`；旧结果时间戳仅在没有新台账时兼容读取 |
| 一次性历史重置 | 原标记 `bean-history-reset-2026-09-22` 保留；已执行的安装不再重置 |

## 验证与维护

```bash
npm test
npm run build
git diff --check
```

- `tests/module-boundaries.test.mjs` 解析 JS 和 Vue 的相对导入与再导出，检查循环依赖、层间依赖和 Chrome API 边界，并编译展示组件。
- `tests/integration.test.mjs` 使用模拟的 Chrome 消息总线连接真实 Worker、离屏后台和弹窗控制器。其余测试用可控时钟、页面和仓储覆盖导航恢复、并发写入、失败重试、价格查询与 UI 更新。
- 发布时同步包版本、锁文件、清单和更新日志，检查 `dist/manifest.json`。自动化测试不登录京东，也不代表真实账号签到或提交价保；站点 DOM、登录状态和网络仍需另行验证。
