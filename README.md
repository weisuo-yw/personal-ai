# personal-ai · AI 小镇（Terrarium Studio / 生态缸）

一个让多个 AI 居民一起"住"在一套公寓和一座小镇里的开源项目。Claude、Gemini、DeepSeek 等模型扮演各自有人设的居民：他们会上班、逛街、买东西、聊天、写日记，也会对天气和你的作息做出反应。你是"房东"，可以在后台观察他们的生活、和他们私聊、审批他们想发到外面的内容。

A small "AI town" where several LLM residents live together in a 3D apartment and town. The frontend is a Vue 3 + Three.js app that renders the world and talks to a backend over HTTP and WebSocket.

> 当前仓库已包含**前端**（`frontend/`）。**后端**（`backend/`）正在整理，稍后补上。

---

## 功能一览

- **3D 公寓与小镇**：Three.js 渲染的等距视角公寓和小镇，包含咖啡馆、图书馆、电玩厅、跳蚤市场、夜市、快递驿站、便利店、手作工坊等场馆。居民会在场馆之间寻路步行，有碰撞、遮挡淡出和天光变化。
- **AI 居民**：每位居民都有表情、动作、心情和"内心活动"，会根据天气换衣服。支持 Live2D 立绘（需要自备 Cubism SDK 和模型，见下文）。
- **事件流与时间线**：实时展示居民的动作、对话和小镇里发生的事，并提供日报、总览和每日评分。
- **房东后台**：
  - 和居民一对一私聊；
  - 商店、钱包流水、公用基金、盲盒、家具摆件和手作装饰；
  - 审批中心：居民想发到贴吧、抖音的评论草稿，要房东批准后才会发出，可以设置发布策略；
  - 小镇导演、季度运营和语料风格等管理面板。
- **咖啡师 NPC**：小镇里的咖啡师可以和居民进行多轮对话。
- **音乐**：按镜头焦点切换不同房间的声道，居民也会"学音乐"。
- **天气与日照**：使用真实天气和日出日落时间驱动场景光照。
- **三种运行形态**（同一套代码）：
  - `admin`：完整管理后台（默认）；
  - `desk`：精简的桌面伴侣模式；
  - `wallpaper`：Wallpaper Engine 动态壁纸，无界面，可随音频律动。
- **只读分享**：`share-server` 只把白名单里的只读接口代理给外部访客，可以安全地把小镇分享给朋友看。
- **Mock 模式**：没有后端也能运行，内置一套完整的模拟数据，方便开发和演示。

## 技术栈

| 部分 | 技术 |
| --- | --- |
| 前端框架 | Vue 3 · Pinia · TypeScript |
| 3D 渲染 | Three.js（GLB 模型，Draco 压缩） |
| 构建与测试 | Vite 6 · Vitest · vue-tsc |
| 美术管线 | Blender（Python 脚本生成场景，导出 GLB）· sharp（精灵图处理） |
| 与后端通信 | REST（`/api/*`）+ WebSocket（`/ws`），鉴权头 `X-Terrarium-Token` |

## 仓库结构

```
personal-ai/
├── frontend/                 前端（MIT）
│   ├── src/
│   │   ├── api/              后端客户端、各版本接口的类型与归一化、Mock 适配器
│   │   ├── scene/            Three.js 场景：引擎、公寓、小镇、寻路、碰撞、居民动画、装饰
│   │   ├── components/       面板、抽屉、弹窗等界面组件
│   │   ├── stores/           Pinia 状态（world.ts 是核心）
│   │   ├── live2d/           自研的轻量 Cubism 运行时封装
│   │   ├── audio/            音乐控制
│   │   ├── wallpaper/        Wallpaper Engine 桥接
│   │   └── __tests__/        单元测试与接口契约测试
│   ├── public/assets/models/ 公寓与小镇的 GLB 模型
│   ├── blender/              生成场景的 Blender 脚本与布局数据
│   ├── scripts/              资源导入、布局导出、GLB 校验、启动脚本、分享服务器
│   ├── probe/                （可选）宿主机在线状态探针
│   └── docs/                 启动说明、小镇布局原则
├── backend/                  后端（MIT，整理中）
└── LICENSE
```

## 快速开始

需要 Node.js 22 或更高版本。

```bash
cd frontend
npm install
npm run dev
```

打开 <http://localhost:5173/>。没有配置后端时会自动进入 **Mock 模式**，可以直接看到小镇和模拟出来的居民。

Windows 用户也可以直接双击 `frontend/启动生态缸.bat`，详见 [`frontend/docs/launch.md`](frontend/docs/launch.md)（含开机自启）。

### 连接后端

1. 复制配置文件：

   ```bash
   cp .env.example .env.local
   ```

2. 编辑 `.env.local`：

   | 变量 | 说明 |
   | --- | --- |
   | `VITE_TERRARIUM_URL` | 后端地址，直连模式使用，默认 `http://localhost:3456` |
   | `VITE_PROXY_TARGET` | 开发服务器把 `/api`、`/ipc`、`/ws` 代理到这里 |
   | `VITE_TERRARIUM_TOKEN` | 后端鉴权令牌；留空则使用 Mock 模式 |

3. 也可以不改文件，在页面的连接设置里选择数据源（Mock / 直连 / 本机代理），并填写后端地址和令牌。

`.env.local` 已被 `.gitignore` 忽略，令牌不会被提交。

## 常用命令

在 `frontend/` 目录下运行：

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 开发服务器（热更新） |
| `npm run build` | 类型检查并构建到 `dist/` |
| `npm test` | 运行全部单元测试 |
| `npm run typecheck` | 只做类型检查 |
| `npm run build:wallpaper` | 构建 Wallpaper Engine 壁纸到 `dist-wallpaper/` |
| `npm run build:share` / `npm run serve:share` | 构建并启动只读分享站点（默认 `127.0.0.1:4174`） |
| `npm run validate:glb` | 校验 GLB 模型 |
| `npm run check:town` / `npm run check:store` | 校验小镇布局契约、便利店可行走区域 |

分享服务器可以用环境变量配置：`SHARE_UPSTREAM`（后端地址）、`SHARE_TOKEN`、`SHARE_PORT`、`SHARE_HOST`、`SHARE_DISABLE_AUDIT=1`、`SHARE_DISABLE_DIARIES=1`（不对外展示日记）。

## 资源说明

为了避免分发没有再授权许可的素材，以下资源**没有包含在仓库里**。缺少它们时程序会自动降级，代码和测试都能正常运行：

- **居民精灵图与头像**（`public/assets/residents/*/sheets/`、`portrait.webp`）：缺少时居民会用矢量绘制的简易形象代替。可以用 `npm run import:avatars` 从你自己的素材目录导入（通过 `VIDEOCLIPS_ASSETS_DIR` 指定，默认 `./assets-source`）。
- **Live2D Cubism Core**（`public/vendor/live2d/live2dcubismcore.min.js`）：属于 Live2D 的闭源 SDK，需要你自行到 [Live2D 官网](https://www.live2d.com/sdk/download/web/) 下载，并同意其许可协议后放到该目录。
- **Live2D 模型**（`public/assets/live2d/<角色>/`）：放好模型后，在 `public/assets/live2d/manifest.json` 里把对应角色的 `ready` 改为 `true`。
- **Blender 工程文件**（`*.blend`）：仓库只保留生成场景的 Python 脚本和导出好的 GLB。

## 宿主机探针（可选）

`frontend/probe/` 可以把"你正在用哪个程序、空闲了多久"告诉后端，让居民感知你的作息。探针只发送进程名、空闲秒数和主机名，**不会截图，也不读取窗口标题**，发送前会再做一次隐私校验。

```bash
cd frontend/probe
cp probe-config.example.json probe-config.json   # 填入后端地址和令牌
node host-presence-probe.mjs --dry-run           # 只打印将要发送的内容
```

Windows 下可以用 `install-task.ps1` 注册为登录时自动运行的计划任务，用 `uninstall-task.ps1` 移除。

## 后端

后端负责驱动居民（调用各家大模型）、维护世界状态、提供 REST 和 WebSocket 接口，代码正在整理中，会放到 `backend/` 目录。前端需要的接口可以参考 `frontend/src/api/`（例如 `client.ts`、`types.ts`），以及 `frontend/src/api/mock-adapter.ts` 里的模拟实现。

## 参与贡献

欢迎提 Issue 和 Pull Request。提交前请在 `frontend/` 下确认这两条命令都能通过：

```bash
npm run typecheck
npm test
```

## 许可证

前端和后端都使用 [MIT 许可证](LICENSE)，`frontend/` 和 `backend/` 目录里各有一份。第三方组件（Three.js、Vue、Draco 解码器等）遵循各自的许可证；Live2D Cubism Core 不包含在本仓库中。
