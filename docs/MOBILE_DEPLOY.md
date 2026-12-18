# SpeakLoop 移动端打包与公网部署指南

本指南覆盖两件事：把 FastAPI 后端部署到 Render 得到公网地址，以及把 React H5 用 Capacitor 打包为可安装的 Android APK。

业务契约字段、`schemas.py`、`api.md` 均未改动；`DiagnosisResult` 仍是五字段，前端只读展示后端返回。本包不保存原始音频/视频/人脸数据，视觉指标只传聚合数值。

## 0. 架构与请求路径

- 浏览器/APK 请求的根地址由 `VITE_API_BASE_URL` 决定，值为**后端根地址，不带 `/api`、不带结尾斜杠**（例如 `https://your-api.onrender.com`）。
- 客户端在根地址后自行拼端点：`${API_BASE}/diagnose`、`${API_BASE}/drills`、`${API_BASE}/skills`、`${API_BASE}/training/today`。
- 后端路由本身**没有** `/api` 前缀（`/diagnose` 等）。本地开发时浏览器走 Vite 的 `/api` 代理，由 `vite.config.js` rewrite 去掉 `/api` 再转发到 `127.0.0.1:8000`，因此本地 `VITE_API_BASE_URL` 留空即用 `/api`，行为不变。
- 打包 APK 时 WebView 源为 `https://localhost`（`capacitor.config` 中 `androidScheme: "https"`），后端 CORS 默认已允许该源及 `capacitor://localhost`、`http://localhost` 等；如需收紧用环境变量 `SPEAKLOOP_CORS_ORIGINS`（逗号分隔）覆盖。

## 1. Render 部署后端

1. 在 Render 新建 **Web Service**，连接本仓库，选择后端所在目录作为根目录（Render 的 Root Directory 设为 `backend`，以保证 `app/main.py` 位于工作目录）。
2. 构建与启动配置：
   - Runtime: **Python 3.11+**
   - Build Command: `pip install -r requirements.txt`
   - Start Command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - `$PORT` 由 Render 注入，无需手填。命令中的 `app.main:app` 对应 `backend/app/main.py` 中的 FastAPI `app` 对象。
3. 环境变量（可选）：
   - `SPEAKLOOP_CORS_ORIGINS`：逗号分隔的允许源，例如 `https://localhost,http://localhost,capacitor://localhost`。不设置则使用代码内默认列表。
   - `SPEAKLOOP_WHISPER_MODEL`：启用真实转写时的模型名（默认 `base`）；`requirements.txt` 中 `openai-whisper` 默认注释，未安装时自动降级为模板诊断，不影响 200 响应与五字段。
   - 健康检查路径：`GET /health`，返回 200 即可确认进程就绪。
4. 部署完成后记录 Render 给出的服务根地址，例如 `https://your-api.onrender.com`。下一步会用到。

> 若 Render 的 Root Directory 无法单独设为 `backend`，可保持仓库根为工作目录，并把 Start Command 改为 `uvicorn backend.app.main:app --host 0.0.0.0 --port $PORT`，同时把 Build Command 改为 `pip install -r backend/requirements.txt`。二选一，不要同时用。

## 2. 打包 Android APK（Capacitor）

前置条件：Node.js 18+、Android Studio（含 Android SDK）、Java JDK 17。

**关键第一步**：Vite 在 `npm run build` 时会把 `VITE_API_BASE_URL` 内联进产物。打包前必须先创建 `.env` 并写入真实后端地址，否则 APK 会请求本地 `/api`。

```bash
cd client
npm install

# 1) 设置公网后端根地址（不带 /api、不带结尾斜杠）
cp .env.example .env
# 编辑 .env：VITE_API_BASE_URL=https://your-api.onrender.com

# 2) 初始化 Capacitor 配置（首次，仓库 package.json 已含 capacitor 段，可跳过）
npm run cap:init

# 3) 添加 Android 平台（首次）
npm run cap:add:android

# 4) 每次改前端后：重新构建并同步到 Android 工程
npm run cap:build:android        # = npm run build && cap sync android

# 5) 用 Android Studio 打开工程并构建 APK
npm run cap:open:android
# Android Studio 中：Build > Build Bundle(s)/APK(s) > Build APK(s)
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

打包正式包（release）时在 Android Studio 使用 `Build > Generate Signed Bundle / APK` 并配置签名密钥；签名凭据不入库、不入文档。

常用脚本（`client/package.json`）：`cap:init`、`cap:add:android`、`cap:sync`、`cap:build:android`、`cap:open:android`。

## 3. AndroidManifest 权限

Capacitor 生成的 `android/app/src/main/AndroidManifest.xml` 默认已含网络权限。使用录音功能需确认以下权限存在（缺失则补上）：

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.RECORD_AUDIO" />
```

注意事项：
- `RECORD_AUDIO` 属于运行时危险权限，Android 6.0+ 必须在 App 内动态申请；Capacitor 的 `@capacitor/core` 不自动弹权限框，录音前需通过插件或原生代码申请，否则 `getUserMedia` 会失败。
- 若只用麦克风录音、不启用摄像头视觉分析，无需 `CAMERA` 权限。本项目的视觉辅助分析基于用户录入的聚合数值，不上传原始画面。
- `android:usesCleartextTraffic="true"` **不要**开启：后端是 HTTPS，明文流量无必要且降低安全性。
- WebView 源为 `https://localhost`（`androidScheme: "https"`），与后端 CORS 默认源一致。

## 4. 手机验证清单

安装 APK 到真机后逐项确认：

- [ ] App 能打开，首页加载无白屏；`GET /health` 对应的连通性正常（可先在手机浏览器打开后端 `/health` 返回 200）。
- [ ] 录音按钮可用：首次录音弹出麦克风权限，允许后可正常开始/停止；拒绝权限时给出可读提示而非崩溃。
- [ ] 上传录音点「查看诊断报告」返回 200，`DiagnosisResult` 五字段齐全（session_meta / transcript / items / skill_states / overall_scaffold_level）。
- [ ] 报告页「重听此处」点击后从 `time_range[0]` 开始播放该段真实录音；演示数据入口无音频时只显示提示、不报错。
- [ ] 训练页今日训练、自动录音测评、提交后掌握矩阵刷新均正常；integrated task 标题在 L2 微练习时不出现「完整演讲」字样。
- [ ] 视觉辅助分析：演示数据入口可预览建议；不上传原始画面，仅聚合数值参与诊断。
- [ ] 断网/弱网时给出「网络不可用，请重试」提示，本地录音保留、不丢失。
- [ ] 全程无真实姓名/学校/API Key/真实音频文件名出现在 UI 或日志。
- [ ] 卸载重装后无残留用户数据（v1 为内存态，不落库、不落原始音频）。

## 5. 排错速查

- **APK 请求打到 localhost**：`.env` 未生效或 build 时未加载。确认 `client/.env` 存在且值正确，改完必须重新 `npm run build && cap sync android`。
- **CORS 预检失败（403/No 'Access-Control-Allow-Origin'）**：确认后端 CORS 默认源含 `https://localhost`，或 `SPEAKLOOP_CORS_ORIGINS` 已包含 APK 实际源。
- **录音报 MIC_UNSUPPORTED**：`RECORD_AUDIO` 未动态申请或 WebView 未获授权；检查运行时权限与 `getUserMedia`。
- **`GET /health` 200 但诊断 400**：检查 `reference_text` 非空、`anxiety_before` 在 1—5；`visual_metrics` 传的是 JSON 字符串形式的聚合数值。
