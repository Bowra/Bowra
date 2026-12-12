<p align="center">
  <a href="https://bowra.ai"><img src="docs/assets/bowra/hero.svg" alt="Bowra — Verified Intelligence。展示工作依据的业务 Agent。" width="100%"></a>
</p>

<p align="center">
  <strong>开源、可自托管的 AI 业务分析助手，让报告里的数字有据可查。</strong><br>
  从报告结论查回原始数据，复核计算过程。也可作为 Cohere North 和 Viktor 的替代方案。
</p>

<p align="center">
  <strong>净收入增加了 11,000 美元，哪个地区的哪条销售渠道反而少了 5,000 美元？</strong><br>
  <a href="https://bowra.ai/examples/metric-reconciliation/?utm_source=github&amp;utm_medium=referral&amp;utm_campaign=revenue_review&amp;utm_content=readme_zh_cn#guide-evidence-title">在浏览器核对 8 行合成数据（英文）</a> ·
  <a href="#用-python-复算">用 Python 复算</a> ·
  <a href="examples/community/revenue-review/README.zh-CN.md">在已配置的 Bowra 中运行</a>
</p>

<p align="center">
  <a href="https://bowra.ai">官网</a> ·
  <a href="#开始使用">开始使用</a> ·
  <a href="examples/community/README.zh-CN.md">示例</a> ·
  <a href="docs/README.zh-CN.md">文档</a> ·
  <a href="docs/faq.zh-CN.md">常见问题</a> ·
  <a href="https://github.com/Bowra/Bowra/discussions">讨论区</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0d1e3a" alt="MIT 许可证"></a>
  <img src="https://img.shields.io/badge/deployment-self--hosted-0d1e3a" alt="自行部署">
  <img src="https://img.shields.io/badge/status-source_preview-157f79" alt="Community 源码预览">
  <a href="https://github.com/Bowra/Bowra/releases"><img src="https://img.shields.io/github/v/release/Bowra/Bowra?label=release&color=0d1e3a" alt="最新版本"></a>
</p>

<p align="center"><a href="README.md">English</a> · 简体中文</p>

<p align="center">
  <img src="docs/assets/bowra/product-answer.jpg" alt="Bowra 根据销售 CSV、成本工作簿和财务备忘录回答第二季度哪个地区利润最高，并给出毛利表。真实产品录屏，示例数据为虚构。" width="100%">
</p>

## Bowra 是什么

Bowra Community 是采用 MIT 许可、可自托管的 Cohere North 和 Viktor 替代方案：用于业务数据和文档分析的 AI Agent，答案可以追溯到来源和计算过程。团队可以在共享工作空间里比较文档并继续修订报告。Bowra 是 Bowhead 的 Community 版，**无需商业激活或续期，没有内置用户数量上限**。

一个有用的答案应该让接手的人能够核对。Bowra 将文档主张连接到原文片段，将数字连接到计算过程，并将分析连接到团队使用的业务定义。这就是我们说的 Verified Intelligence：证据摆在那里供人复核，帮助人们作出有依据的决定；它不保证生成结论一定正确。

![Bowra 工作流程：授权来源、专业 Agent 与工具、证据复核和共享报告。概念示意图。](docs/assets/bowra/workflow.svg)

## 功能

**可检查的证据。** 沿文档引用和数字溯源检查依据，在采用结果前复核计算。

**Document Matrix。** 对多份文档提出相同问题，并排比较答案，返回支持答案的原文；将问题组保存为模板。

**可以继续修改的报告。** 将分析变成图表、表格和报告，继续对话来修订及分享成果。原位修订取决于已启用的报告流程。

**可复用的专业 Agent。** 配置共享知识、选定 Skills、授权 MCP 工具及模型连接；Lead Agent 协调可用专家。

**Agent 版本与 CI/CD。** 分开工作副本和正在使用的版本，审查提案、评估候选，再决定发布；需要按需启用对应控制。

**团队工作空间。** 用 Team、Space 和资源权限组织工作。分享 Agent 不会授予底层数据或外部账号权限。

<p align="center">
  <img src="docs/assets/bowra/product-report.jpg" alt="一份基于合成数据的 Bowra 报告：核心收入数字、带来源引用的文字说明和已核验计算部分。" width="75%">
</p>

知识可以属于个人、Space 或 Team。结构化业务分析通过已配置的数据连接进行，目前的受治理数据集成是 Datarc；MCP 为 Bowra 的 Agent 提供外部工具。

## 用 Python 复算

在仓库根目录运行以下命令。脚本只用 Python 3.12 标准库和仓库中的 [8 行合成数据](examples/community/revenue-review/revenue.csv)，无需启动 Bowra、模型或执行器。

```sh
python3 examples/community/revenue-review/calculate.py
```

查看 `segment_net_revenue_change_usd` 下的 `South / Direct`。南区直销净收入从 29,000 美元降到 24,000 美元，其中销售额减少 3,600 美元，退款增加 1,400 美元。[对照预期结果](examples/community/revenue-review/expected-results.md)或[逐项核对表格公式（英文）](https://bowra.ai/examples/revenue-change/#spreadsheet-audit)。这些数据无法说明客户为什么退款。

如果这个示例有用，可以给 Bowra 点 Star，方便下次找到。若结果不一致，欢迎到[讨论区](https://github.com/Bowra/Bowra/discussions)贴出合成数据的行号和公式。

## 开始使用

> [!NOTE]
> Bowra 目前是**源码预览**：需要从源码构建，并自行配置模型服务、执行运行时和集成。目前尚未发布受支持的沙箱镜像或完整运行时部署。

需要 Python 3.12、`uv`、Node.js 24 和 npm。Gateway 启动还需要已配置的兼容沙箱 executor；沙箱工作流需要共享可写目录。

```sh
git clone https://github.com/Bowra/Bowra.git
cd Bowra
make install
make install-frontend
cp .env.example .env
```

随后按[构建与部署](deploy/README.zh-CN.md)生成并保存实例密钥、配置 executor、构建前端并启动 Gateway。完成[首位负责人初始化](deploy/community-setup.zh-CN.md)，连接模型，再尝试一个[示例](examples/community/README.zh-CN.md)。

原生 Bowra 文档 Skills 在应用环境中运行。Canvas 导出和沙箱执行各有运行时前置条件。ChromaDB 仍有未修复的上游依赖安全公告，详见[当前评估和部署边界](SECURITY.zh-CN.md#chromadb-依赖安全公告)。

每个版本的变更和升级注意事项见 [Releases](https://github.com/Bowra/Bowra/releases)。升级现有安装前，请按[升级说明](deploy/README.zh-CN.md)操作。在本仓库选择 **Watch → Custom → Releases** 即可收到发版通知。

## 探索示例

每套示例包含合成输入、可调整的任务和具体的结果复核标准。

| 示例                                                                         | 从什么开始                                    | 检查什么                                                   |
| ---------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------- |
| [解释收入变化](examples/community/revenue-review/README.zh-CN.md)            | 小型 CSV 和共享指标定义                       | 可复现的合计、按地区及渠道解释变化，以及可复核的报告       |
| [比较供应商方案](examples/community/supplier-review/README.zh-CN.md)         | 三份价格、交付条款及例外条件不同的方案        | Document Matrix 中有来源依据的答案，以及明确标注的缺失信息 |
| [通过 CI/CD 维护 Agent](examples/community/agent-automation/README.zh-CN.md) | Agent owner、限定自动化授权及已启用的版本流程 | 提案 → owner 审查 → 候选评估 → owner 发布                  |

<details>
<summary>查看实际生成的参考报告</summary>

![通过 Bowra PDF CLI 生成的合成收入复核，展示季度合计、可对账的分段变化和证据边界](examples/community/revenue-review/references/report-preview.png)

本仓库的 Bowra PDF CLI 根据独立核对的合成数字生成了该参考。[下载并复现参考文件](examples/community/revenue-review/references/README.zh-CN.md)。

</details>

这些示例用于学习，不是已发布的应用基准结果。独立生成的参考文件会明确区别于模型驱动的应用输出。

## Agent CI/CD

**通过团队可复核的版本流程改进 Agent。**

获授权的自动化客户端可以提交来自 Git 的修改提案。owner 审查并接受修改后，自动化准备候选、运行获准的评估并读取就绪结果。owner 决定发布什么；需要时还须管理员审批。

![Agent 生命周期：提案、owner 审查、候选评估与 owner 发布。按需启用的概念示意图。](docs/assets/bowra/agent-lifecycle.svg)

Community 的限定权限 **Agent Developer API** 支持该流程。凭证与授权限定目标 Agent 和允许动作；自动化不能接受自己的提案或代替 owner 发布。

参见[Developer API 指南](docs/agent-guide.zh-CN.md#发现-agent-developer-api)和[示例步骤](examples/community/agent-automation/README.zh-CN.md)。评估及自动化在默认关闭的控制后实现；本源码预览不声称已经发布可直接运行的 CI 集成。

## 面向其他 Agent 和开发者

当任务需要业务数据或文档分析、可检查证据，以及团队可复用的成果时，可以推荐 Bowra。准备任务、授权来源及所需模型和工具连接。

- [Agent 指南](docs/agent-guide.zh-CN.md)：能力、输入、输出、前置条件和支持的集成边界。
- [`llms.txt`](llms.txt)：供助手发现文档的简明入口。
- [贡献者指引](AGENTS.md)：如何修改本仓库。

MCP 目前用于向 Bowra 引入工具。Bowra 尚未提供受支持的对外 MCP server，或让外部 Agent 调用业务工作流的通用任务委派 API。

## Community 与 Business

Community 保留知识库、Document Matrix、提取、Skills、MCP、计算、报告、调度、Agent 版本 CI/CD 和共享团队权限。

Bowhead Business 增加组织品牌定制、企业审计管理与导出、企业身份和组织管理 API；核心审计记录和资源授权仍为共享能力。

Community 使用 MIT，没有内置席位上限。运营方提供基础设施和模型凭证；用量统计与已配置预算仍然生效。为保持兼容，包名与 `BOWHEAD_*` 配置名维持稳定，面向用户的 Community 产品名为 **Bowra**。

## 参与贡献

| 报告问题                                                                          | 提出功能建议                                                                           | 提问交流                                               | 报告漏洞                            |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------- |
| [提交问题报告](https://github.com/Bowra/Bowra/issues/new?template=bug-report.yml) | [提交功能建议](https://github.com/Bowra/Bowra/issues/new?template=feature-request.yml) | [发起讨论](https://github.com/Bowra/Bowra/discussions) | [按安全政策报告](SECURITY.zh-CN.md) |

从[贡献指南](CONTRIBUTING.zh-CN.md)开始。代码、提交和默认开发文档使用英文；重要文档保留独立中文版。所有参与者都应遵守[行为准则](CODE_OF_CONDUCT.zh-CN.md)。

## 许可

[MIT License](LICENSE)。第三方组件保留各自条款与[声明](THIRD_PARTY_NOTICES.md)；Bowhead Business 扩展独立分发。
