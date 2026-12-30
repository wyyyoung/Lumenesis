# Lumenesis（格物）

Lumenesis 是一个面向个人研究者的本地科研工作区，用来记录实验过程、保留判断依据，并从新实验中发现值得复核的问题。

- **实验记录**。按课题整理富文本记录，保存草稿、正式提交，并回看历史修订。
- **格物助手**。选择课题和实验记录加入对话，查看引用的资料版本，刷新后继续上次的会话。
- **AI 课题跟进**。结合课题目标和相关历史记录分析已提交实验，把带原文引用的提醒显示在工作台、课题与记录详情。

格物助手提供独立对话入口，右侧可搜索并选入课题与实验记录。对话、引用资料版本和回答状态保存到本地 SQLite，支持历史重开、流式回答、停止生成与失败重试。

进入格物助手会自动恢复上次使用的对话。对话区域上方常驻最近会话，完整历史可从“历史对话”打开。新对话从 `/assistant/new` 开始，发送时立即获得固定会话地址，刷新后可恢复消息和输入草稿。继续已有对话时，后端会携带该会话的历史消息与已引用的资料快照。

选入课题只发送简介、目标和评价标准。实验记录需要单独选入，按发送时选择的版本保存快照。用户消息中的资料卡片可以查看原始引用内容。更正记录不会改写已经保存的对话快照。每轮最多选入 20 份资料，累计上下文超过长度限制时会提示减少资料或新开对话。

React / TypeScript / Vite / Ant Design / Tiptap / TanStack Query，搭配 FastAPI / SQLAlchemy / Alembic / SQLite。

## Windows 本地启动

需要 Git、Node.js 22+、Python 3.11+ 和 PowerShell。在 PowerShell 中运行以下命令：

```powershell
git clone https://github.com/wyyyoung/Lumenesis.git
Set-Location Lumenesis
./scripts/setup.ps1
./scripts/start.ps1 -OpenBrowser
```

打开[工作台](http://localhost:5174)或查看 [API 文档](http://localhost:8000/docs)。停止服务时在项目根目录运行 `./scripts/stop.ps1`。

启动脚本在后台运行前端、API 和分析任务进程，输出日志位于 `.runtime`。数据库位于 `backend/data/gewulab.db`，重启服务后内容保留。启动过程自动执行数据库迁移。

也可在三个终端分别运行：

```powershell
Set-Location backend
../.venv/Scripts/python.exe -m alembic upgrade head
../.venv/Scripts/python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

```powershell
Set-Location frontend
npm run dev
```

```powershell
Set-Location backend
../.venv/Scripts/python.exe -m app.worker
```

## 模型配置

实验记录可以直接使用。启用格物助手或 AI 课题跟进前，在项目根目录执行 `Copy-Item backend/.env.example backend/.env`，然后编辑 `backend/.env`。

| 配置项 | 用途 |
| --- | --- |
| `DASHSCOPE_BASE_URL` | 模型服务的 OpenAI 兼容接口基址，包含服务所需的 `/v1` 路径 |
| `DASHSCOPE_API_KEY` | 模型服务密钥 |
| `BAILIAN_VLM_MODEL` | 服务提供的模型 ID |
| `BAILIAN_VLM_TEMPERATURE` | 生成温度 |
| `BAILIAN_VLM_ENABLE_THINKING` | 格物助手的思考模式开关 |

也可使用 `LLM_BASE_URL`、`LLM_API_KEY` 和 `LLM_MODEL`。后端向基址追加 `/chat/completions`，每次调用时重新读取配置。真实密钥和 SQLite 数据库保存在本地，Git 仅包含配置模板。启用 AI 跟进或把资料加入对话时，相关内容会按该功能的资料范围发送到你配置的服务。

## 使用

创建课题，填写目标和评价标准。在课题的“实验与计划”中创建关联记录，或使用顶部“新建记录”创建独立记录。记录支持富文本、实验条件、结果、想法和下一步，提供保存草稿、正式提交和历史版本查看。搜索可检索课题目标及记录正文。

课题详情中可开启“AI 课题跟进”并设置跟进重点。默认关闭；开启后会先核查最近一条已提交记录，后续正式提交或修订已提交记录时自动分析。模型只接收本课题目标和相关已提交记录，草稿与其他课题不参与。每次最多检索八条记录，输入有长度上限，不代表已经穷尽历史证据。

提醒显示在工作台、课题概览和记录详情，包含关注原因、不确定性、下一步建议、逐字原文引用及记录版本快照。可以查看依据、稍后处理、忽略或重新关注。系统核对引用确实存在于发送给模型的原文中，但判断仍需研究者核查；没有具体发现时不会生成占位提醒。记录、课题目标或跟进范围变化后，旧提醒会标注依据变化。

分析队列、执行租约和结果同样持久化在 SQLite，无需额外队列服务。后台任务中断后可恢复，连接失败最多自动尝试三次，记录详情可手动重试。暂停跟进会停止发布待处理结果。可在 `/api/v1/analysis/worker` 检查任务进程是否在线。

初始数据库为空。如需查看合成示例，执行：

```powershell
Set-Location backend
../.venv/Scripts/python.exe -m app.seed
```

该命令可重复执行，保留已有记录。示例数据明确标有“合成示例”。

## 测试

```powershell
Set-Location backend
../.venv/Scripts/python.exe -m pytest tests -q
```

```powershell
Set-Location frontend
npm run build
```

浏览器验收使用独立测试库和端口，需要安装 Microsoft Edge：

```powershell
Set-Location frontend
npm run test:e2e
```

测试覆盖富文本保存、正式提交、历史版本、搜索、未保存离开提示、网络失败重试、手机布局和课题跟进提醒。后端测试包含独立进程重启后的内容读回、分析去重、连续提交、任务恢复、证据核对与过期结果拦截。

课题及记录接口在 `/api/v1` 下。创建时传入 UUID `request_id`，更新时传入 `expected_version`。记录修改与修订快照在同一事务内提交。SQLite 启用外键、WAL 和写入等待，后端正文索引来自编辑器 JSON。
