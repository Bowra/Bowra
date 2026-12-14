# 从源码构建 Bowra

[English](README.md) | 简体中文

需要 Python 3.12、`uv`、Node.js 24 和 npm。所有命令从独立的社区版仓库根目录执行。已提交的 Gateway 与前端清单都必须选择 `community`；版本选择是构建输入。

Python 依赖使用官方 PyPI 与 files.pythonhosted.org，并保留提交中锁定的版本和哈希。准备新环境时请允许访问这两个地址。Gateway 启动命令会在同一个 shell 中加载 `.env` 并启动服务，兼容 GNU Make 3.81。

## 安装与配置

```sh
make install
make install-frontend
cp .env.example .env
```

首次启动前，只生成一次实例密钥。以下命令将密钥写入私有 `.env`，不会将其打印出来：

```sh
uv run python - <<'PYTHON'
from pathlib import Path
import secrets
from cryptography.fernet import Fernet

path = Path('.env')
text = path.read_text()
for name, value in {
    'BOWHEAD_FERNET_KEY': Fernet.generate_key().decode(),
    'BOWHEAD_JWT_SECRET': secrets.token_urlsafe(48),
}.items():
    placeholder = name + '=\n'
    if placeholder not in text:
        raise SystemExit(f'{name} is already configured; preserve existing keys')
    text = text.replace(placeholder, name + '=' + value + '\n', 1)
path.write_text(text)
path.chmod(0o600)
PYTHON
```

检查 `.env`。默认数据库相对路径为 `.data/sqlite/bowhead.db`，请保持工作目录稳定。升级和恢复时保存两个密钥与全部数据库、对象数据。恢复实例快照会恢复该快照中的账号状态；恢复账号删除前的快照可能恢复该账号。不要把商业版数据库用于首次 Owner 初始化。

本地删除账本位于 `.privacy-ledger/deletions.db`，由 `.env.example` 中的 `BOWHEAD_PRIVACY_LEDGER_DB` 指定。该目录须保持可写，并独立于应用数据库回滚保留。请保留 `BOWHEAD_FERNET_KEY`；恢复应用快照时，不要用旧副本替换账本。账本及删除历史须保密。

## 运行时前提

启动 Gateway 前，必须在 `.env` 中配置可访问、兼容的沙箱执行器，包括 `BOWHEAD_SANDBOX_EXECUTOR_URL` 和 `BOWHEAD_SANDBOX_EXECUTOR_TOKEN`。缺少执行器配置时无法启动。令牌由执行器维护者提供；在执行器端轮换后需要同步更新此部署，错误令牌会导致执行失败。此源码预览不提供已发布的受支持沙箱镜像或完整运行时部署。

调用沙箱执行的工作流还要求 `BOWHEAD_SKILL_WORKDIR_ROOT` 在 Gateway、执行器和 Docker 宿主机中指向同一个可写目录，并使用完全相同的绝对路径。执行器将每次运行的子目录挂载到沙箱内。远程接口可访问或 SSH 隧道连接成功不代表文件系统已经共享。开放这些工作流前，应验证真实执行、隔离与输出文件下载。原生 `bowra-docx`、`bowra-pdf`、`bowra-pptx` 和 `bowra-xlsx` 文档 Skill 使用应用环境中已安装的依赖执行，不要求沙箱共享目录。

## 构建与启动

```sh
make typecheck-frontend
make build-frontend
cd packages/bowhead_frontend && npm run build:html-preview-transform && cd ../..
make lint
make run-gateway
```

前端默认构建英文。`deploy/Dockerfile.app` 的应用镜像会构建全部受支持的界面语言；以上源码命令为本地开发构建一种语言。已保存的语言选择优先；未设置时，在存在相应语言构建的前提下跟随浏览器或系统语言。

`make run-gateway` 导出私有 `.env` 配置，检查安装来源，完成受支持的迁移与回填准备，然后在 8080 端口启动 Uvicorn。打开 `http://localhost:8080/activate/`，在另一个终端、同一目录和配置下读取待初始化凭证：

```sh
uv run python -m bowhead_gateway.installation setup-token
```

完成[社区版初始化](community-setup.zh-CN.md)，登录并配置团队模型凭据。模型服务、数据源、邮件和 MCP 连接分别需要相应凭据及权限。社区版不要求商业激活、不内置用户数上限；账号权限和用量预算仍然生效。

发送系统邮件时，请配置 SMTP 服务及服务商授权的 `BOWHEAD_SMTP_FROM` 发件地址，或在团队邮件服务中保存已授权的发件地址。社区版不提供默认发件域名，缺少发件地址时不会投递。在对话中发信必须配置团队邮件服务。

前端开发需要热更新时，在 Gateway 运行期间执行 `make run-frontend`，API 请求会代理至 8080 端口。如果修改 Gateway 端口，同时调整 `BOWHEAD_GATEWAY_URL`、`BOWHEAD_EXPORT_FRONTEND_BASE_URL` 和开发代理目标。这些是内部回调地址；导出渲染器必须能访问已构建的前端。

## 执行运行时与发布

Canvas 导出需要独立的本地渲染工具链：Node.js、Poppler（`pdftoppm`）、LibreOffice（`soffice`，用于 PowerPoint 和电子表格导出）、锁定的前端 npm 依赖以及 Playwright Chromium。先安装适合操作系统的软件包，再从前端目录安装浏览器：

```sh
cd packages/bowhead_frontend
npx playwright install chromium
```

Linux 还需按所用发行版的 Playwright 系统依赖说明安装浏览器所需的系统库。就绪端点检查部分可执行文件和脚本路径，不能证明浏览器已安装或导出能够成功。请使用实际工具链分别测试 PDF、PowerPoint 和电子表格导出。本地 Canvas 渲染与沙箱 Skill 执行的依赖不同。

可以通过 `docker build -f deploy/Dockerfile.app -t bowra-app:local .` 构建应用镜像。应用镜像只是部署组件之一；该命令不会构建沙箱、发布镜像或构成完整生产部署。运行时组成必须使用独立审查过的组件和持久配置。

应用构建使用 Node.js 24.22.1 和更新后的前端依赖锁。沙箱及 HTML 默认限制现在遵循团队设置，并受部署上限约束；普通沙箱请求默认 120 秒，部署默认上限为 600 秒。Gateway 与独立管理的 executor 限制必须一致；旧 executor 可能仍执行较小上限。源码预览不提供沙箱镜像；使用自定义 JavaScript Skill 前，请在运营者提供的运行时验证 Node.js 24 与隔离边界。

## 开发检查

参见[贡献说明](../CONTRIBUTING.zh-CN.md)。按修改范围选择测试，保持生成的主题登记表与 `config/theme_surface_coverage.yaml` 一致，保留第三方声明。升级已初始化的实例前先备份完整恢复材料。

## 升级已有实例

首次启动升级版本前，停止全部写入，并保存完整恢复集：十二个 SQLite 数据库及布局元数据、存储对象、Chroma 目录和实例配置，包括原有加密密钥与 JWT 密钥。自动迁移备份只包含登记的 SQLite 数据库及已有布局元数据，完整恢复快照需另行建立。

本次迁移链前进至 `0259_team_departments`，保留既有数据及旧提问卡的兼容读取方式。正常启动准备会协调全部数据库文件，再提供请求服务；不要手工盖章、只迁移一个文件或让旧应用打开新布局。回滚时，一并恢复与旧源码匹配的全部数据库、布局、对象及配置。恢复账号删除前的快照可能恢复该账号。先在恢复集副本上验证升级。

## HTML 与 SVG 视觉自检

所选模型支持图片输入时，视觉自检可检查已保存的 HTML 和 SVG。请按上方命令构建预览转换脚本。运维提供的文档执行器须声明 `html-view-v1` 能力，并在隔离运行时内提供 Chromium 工作进程。缺少该能力时返回 `renderer_unavailable`。依赖视觉检查前，请在实际运行时中验证截图。

**过程文件清理默认开启。** `0250_process_files` 新增内容库记录，升级后后台也会分批检查旧任务。已结束任务的合格过程文件在结束 24 小时后永久清理；最终交付、保留、分享或其他受保护文件按既有条件保留。仅在代码运行记录中提及，不再单独阻止清理。若需在升级后检查旧文件，首次启动前设置 `FEATURE_PROCESS_FILE_CLEANUP=0`；重新开启前先复核需保留的文件。详见[文件资料库](../docs/help/files-library.zh-CN.md)。

归档空间不会自动永久删除。永久删除默认关闭（`FEATURE_SPACE_PERMANENT_DELETE=0`），需部署者明确开启。空间归档超过 30 天后，团队负责人或管理员在聊天中审阅并应用确认卡才会提交；团队设置页选择“永久删除”则立即提交不可逆的删除申请；缺少可靠历史归档时间的空间从升级时开始等待。确认后的后台清理不可恢复，会删除关联数据和文件。额度 CSV 用 `session_id`、`reference_id` 替代 `turn_id_short`，请调整依赖旧列名的脚本。团队工具按需加载已正式发布。请删除退役的 `FEATURE_ON_DEMAND_TEAM_TOOLS` 配置；设为 `0` 不再恢复旧声明方式。明确指定工具和来源核验运行仍遵循原有行为。

本版保留至 `0259_team_departments` 的完整不可变迁移链，涵盖本地部门树、个人首页状态、加密追踪依据及 Feishu 兼容表；Feishu 表迁移不会自动开启团队登录；管理员仍须配置并验证团队应用、登记 HTTPS OAuth 回调并明确启用登录。企业 OIDC 与企业微信仍为 Business 模块。Home Timeline、动态页和原生交互式计算默认关闭。个人 OAuth 预设需要 HTTPS 和服务账号；Composio 经确认的调用可能消耗所有者的外部服务余额。升级前请阅读 [Community 版本说明](../docs/help/release-notes/releases/v1.8.75.zh-CN.md)，保留原加密/JWT 密钥及完整配套恢复集，不要让旧应用打开迁移后的数据库。
