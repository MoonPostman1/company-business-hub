<p align="center">
  <img src="docs/assets/overview.png" alt="LZX Work 经营概览，展示项目回款与成本趋势、今日优先事项和待审批单据" width="920">
</p>

<h1 align="center">公司业务中台</h1>

<p align="center">
  LZX Work · 基于 DeepSeek Harness 的团队办公助手<br>
  用一句话查项目、跟回款、办报销。每个人独立登录，确认后的单据按岗位流转。
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-087965?style=flat-square" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/DSH-0.3.0--rc.1-0b6ff4?style=flat-square" alt="DeepSeek Harness 0.3.0-rc.1">
  <img src="https://img.shields.io/badge/Node.js-22.18%2B-339933?style=flat-square&amp;logo=node.js&amp;logoColor=white" alt="Node.js 22.18+">
  <img src="https://img.shields.io/badge/PostgreSQL-17-336791?style=flat-square&amp;logo=postgresql&amp;logoColor=white" alt="PostgreSQL 17">
  <img src="https://img.shields.io/badge/Redis-7-c94132?style=flat-square&amp;logo=redis&amp;logoColor=white" alt="Redis 7">
  <img src="https://img.shields.io/badge/local--first-optional%20API%20key-087965?style=flat-square" alt="支持本地模式，模型密钥可选">
</p>

<p align="center">
  <a href="#快速安装"><strong>快速安装</strong></a> ·
  <a href="#首次登录"><strong>首次登录</strong></a> ·
  <a href="#对话示例"><strong>对话示例</strong></a> ·
  <a href="hub/README.md"><strong>使用手册</strong></a> ·
  <a href="https://github.com/MoonPostman1/company-business-hub/issues"><strong>反馈问题</strong></a>
</p>

> [!NOTE]
> **第一次使用，不需要 API Key。** 新安装从空白账本开始，管理员自己创建账号和密码。页面截图中的员工、客户、项目和金额均为虚构示例。

> [!IMPORTANT]
> **在确认卡上核对，点击确认后才写入业务账本。** 聊天里说“确认提交”不会代替点击。每个人的对话、草稿、记忆和模型配置分别保存，正式单据按权限流转。

## 什么是 LZX Work

周一开会前，老板想知道一个项目做到了哪一步，设备还在谁手里，尾款有没有逾期。把这几个问题一起交给办公助手，它会查看当前账号能访问的项目、设备和收款记录，给出核对结果并生成可下载的汇报。

<p align="center">
  <img src="docs/assets/chat.png" alt="在本地模式下核对项目进度、设备占用和回款风险，下载 PPTX 汇报" width="920">
</p>

团队也可以直接在对话里办事。员工上传发票，补充项目和事由，核对金额后提交。财务看到待办，完成初审，老板终审通过后，财务再登记打款凭证。申请人可以随时追问“我的报销到哪一步了？”

## 五个业务模块

| 模块 | 谁在用 | 能完成的工作 |
| --- | --- | --- |
| 考勤请假 | 全员、人事财务 | 定位签到与签退、请假、补签、加班、按日或月核对出勤 |
| 客户管理 | 销售、老板 | 建档、查重、记录跟进、查看履约信用和关联项目 |
| 项目管理 | 销售、项目经理、实施 | 立项、合同登记、排期分工、现场汇报、验收、结项 |
| 财务管理 | 申请人、财务、老板 | 票据识别、费用报销、审批、应收催办、成本与现金流分析 |
| 仓库管理 | 实施、仓管、财务 | 领用与转交、归库质检、维修、损耗赔偿、余料退回 |

[工作清单与目标计划](hub/docs/Phase12-13-主动办公与目标执行.md)可把多项任务放在一起跟进。[组织管理](hub/docs/Phase14-15-决策辅助与组织交接.md)负责员工入职、调岗、代理和交接。[运行中心](hub/docs/Phase16A-运行中心与备份恢复.md)提供诊断、备份和恢复演练。

## 本机工作台与演示环境

| 环境 | 初始内容 | 适合做什么 |
| --- | --- | --- |
| 本机工作台，默认端口 `3095` | 新安装由你创建首个管理员。升级已有安装时沿用原账本 | 日常使用、组织协作、长期保存记录 |
| Docker 开发环境，端口 `3105` | 独立的虚构项目和演练角色，使用本机一次性激活码 | 试跑审批、报销和仓库流程 |
| Docker 空白环境，端口 `3106` | 独立空账本，首次设置管理员 | 验证首次安装、迁移与恢复 |
| [可选的 Vercel 访客预览](hub/vercel/README.md) | 临时样例，不连接公司数据库 | 浏览产品功能，请勿填写真实业务资料 |

## 环境要求

- 本机工作台推荐使用 macOS、Node.js 22.18 或更高版本、npm 和已启动的 Docker Desktop（含 Docker Compose）。
- 推荐用 Chrome 打开。定位、语音和扫码需要浏览器授权。本机票据识别和 macOS 启动器构建需要 Xcode 命令行工具。
- 首次安装需要联网下载依赖和容器镜像。应用会准备 PostgreSQL 和 Redis，无需事先创建数据库账号。

## 快速安装

在终端里进入准备存放项目的目录，执行以下命令。

```bash
git clone https://github.com/MoonPostman1/company-business-hub.git
cd company-business-hub
npm start
```

打开 [本机工作台](http://127.0.0.1:3095/)。如果浏览器没有自动打开，直接点击链接。终端保持运行，按 `Ctrl+C` 可以停止应用。以后在项目目录里再次执行 `npm start` 即可。

<details>
<summary>macOS 用户可以构建双击启动器</summary>

```bash
npm run build:launcher
```

构建完成后，双击项目目录里的 **LZX Work 总启动器.app**。在启动器里可以打开工作台和激活码文件夹。请将启动器留在项目目录。

</details>

## 首次登录

### 创建第一个管理员

1. 看到 **创建管理员账号** 时，在安装电脑上打开项目内的 `secrets/员工激活码/首次设置.txt`，复制一次性设置码。
2. 填入自选账号、姓名、设置码和两次新密码。账号同时作为工号，可以用字母、数字、短横线和下划线。密码长度为 15 至 128 个字符，可以使用长句。
3. 点击 **创建并进入工作台**。首次设置入口随即关闭。设置码 7 天内有效，未使用就过期时，重启服务可生成新码。

<p align="center">
  <img src="docs/assets/setup.png" alt="首次设置界面，安装者自行输入管理员账号、姓名、一次性设置码和新密码" width="620">
</p>

### 邀请同事

1. 管理员打开 **组织管理**，办理入职，填写同事的工号、姓名、部门和岗位，核对确认卡。
2. 在本机的 `secrets/员工激活码/` 找到该员工对应的文件，单独把本人工号和激活码交给本人。
3. 员工在登录页选择 **首次登录**，输入工号和一次性激活码，自行设置密码，也可以另设个人登录名。以后使用登录名或工号登录。

激活码只能使用一次，7 天后过期。遗忘密码时，管理员核实身份后可运行根目录的 **重发员工激活码.command**。重发会让旧登录失效，员工需重新设置密码和个人模型密钥。

### 选择对话模型

默认使用本地模式。需要云端模型时，点聊天框的 **API 设置**，选择 DeepSeek 官方或 AIHubMix，填入自己的密钥，测试连接后保存。其他员工需分别配置。云端处理会把本轮输入、脱敏后的近期上下文和授权工具结果发给所选服务商，可能产生费用。

## 对话示例

新账本可以先试前两句。涉及项目、客户或单据时，请换成账本里已有的名称，或在独立开发环境使用示例数据。

| 目标 | 试着这样说 |
| --- | --- |
| 安排今天的工作 | “今天有哪些事要我优先处理？” |
| 查本人申请 | “我的请假申请审批到哪一步了？” |
| 更新项目进度 | “海川智造项目完成了 75%，今天联调通过，明天做负载测试。” |
| 提交费用报销 | 拖入发票后说“报销海川智造项目现场调试的住宿费。” |
| 做周会汇报 | “核对海川智造项目的实施进度、设备占用和回款风险，生成项目汇报 PPT。” |

## 本地数据与导出

| 内容 | 保存位置与使用方式 |
| --- | --- |
| 设置码、员工激活码 | 本机项目的 `secrets/`。只交给对应本人，使用后清理副本 |
| 业务记录、账号校验信息 | PostgreSQL。登录密码只保存加盐校验值 |
| 附件、个人模型密钥、服务配置 | 本机服务目录。运行 `npm run hub:paths` 查看位置。模型密钥以受限权限的文件保存，需保护主机及备份 |
| 汇报与报表 | 按当前账号权限生成，在对话中下载 PPTX、Excel 等文件 |
| 备份与恢复密钥 | 按[备份与恢复说明](hub/docs/Phase16A-运行中心与备份恢复.md)分开保管 |

默认仅允许本机访问。让同事从其他设备连接前，请先准备受控的网络环境和 HTTPS。外部 OA 需另行配置与授权。系统登记付款、开票和核销凭证，不直接操作银行或税务平台。

## 运行检查

```bash
npm run hub:doctor
npm test
npm run test:hub:pg
npm run test:hub:browser
```

数据库测试需要本机数据库与 Redis 服务，浏览器测试需要 Chrome。要单独验证 Docker 首次安装和备份恢复，可运行 `npm run test:hub:docker`。更多命令见[使用手册](hub/README.md)。

## 开源许可

LZX Work 的自有代码采用 [MIT 许可证](LICENSE)。欢迎使用、修改和商用。分发代码或其实质性部分时，请保留原版权声明和许可文本。

所用的第三方组件分别遵循各自的许可，详见[第三方组件说明](THIRD_PARTY_NOTICES.md)。云端模型和外部 OA 需要自行配置。个人 OA 的差旅材料导出还依赖额外的本地文档运行环境。

## 反馈与协作

提交 [Issue](https://github.com/MoonPostman1/company-business-hub/issues) 时，请说明使用的岗位、复现步骤、预期和实际结果。请用虚构内容复现，不要附上真实账号、密码、密钥、激活文件、客户资料或完整业务截图。
