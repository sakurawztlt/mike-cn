# Mike

![Mike](docs/assets/link-image.jpg)

Mike (MikeOSS) is an open-source legal AI platform for document review,
drafting, and legal research.

It combines a Next.js frontend, an Express backend, Supabase Auth/Postgres,
and Cloudflare R2-compatible object storage.

Website: [mikeoss.com](https://mikeoss.com)

![Mike assistant home screen](docs/assets/mike-home.png)

## Features

- Chat with legal documents and open matters
- Review documents and apply suggested edits
- Run reusable assistant and tabular-review workflows
- Organize projects, folders, and a document library
- Verify citations and research US case law with CourtListener
- Work from Microsoft Word with the task-pane add-in
- Run supported language models locally through Ollama

## Quick start

The included Docker Compose stack runs Mike, Supabase, RustFS object storage,
and local email capture without requiring managed infrastructure.

1. Copy the local environment templates:

   ```bash
   cp .env.example .env
   cp backend/.env.example backend/.env
   ```

2. In `backend/.env`, set `DOWNLOAD_SIGNING_SECRET` and
   `USER_API_KEYS_ENCRYPTION_SECRET` to separate values generated with:

   ```bash
   openssl rand -hex 32
   ```

3. Add an Anthropic, Gemini, or OpenAI API key to `backend/.env`, unless you
   plan to use Ollama exclusively.

4. Start the stack. Either run the published images (built once in CI, with
   their Sentry source maps and release) by pinning a version in `.env`:

   ```bash
   echo "MIKE_IMAGE_TAG=$(cat VERSION)" >> .env
   docker compose pull && docker compose up --no-build -d
   ```

   or build everything from this checkout:

   ```bash
   docker compose up --build
   ```

5. Open [http://localhost:3000](http://localhost:3000) and create an account.

To stop, run `npm run stack:down` rather than `docker compose stop`: stopped
containers are never removed on their own and keep images and volumes in use.
See "Stop and clean up" in `docs/local-development.md`.

The bundled credentials and infrastructure are intended for local development
only. See [Local development](docs/local-development.md) for service endpoints,
authentication behavior, Ollama setup, and first-run guidance.

### Deploy on Vercel

To run Mike without Docker or servers of your own, deploy it to Vercel with a
Marketplace Supabase project for the database, sign-in and files. See
[Deploy on Vercel](docs/vercel.md) for the one-click button and its limits.
Open your new deployment as soon as it is ready: its first visitor creates
the first account.

### Telemetry

Mike sends scrubbed error reports (no document content, user identities, or
request data) to the project's Sentry by default. Development builds (`next dev`,
the backend run from source, the add-in's dev server) send nothing unless you
set a DSN yourself. Set `SENTRY_DISABLED=true` to
opt out, or set `SENTRY_DSN` and `FRONTEND_SENTRY_DSN` to use your own. The
backend's structured logs and counters are sent only if you set
`SENTRY_LOGS=on`. Both
take effect at runtime for the published images as well, because browser
reports travel through the Next server. See the
[observability guide](docs/observability.md) for the exact policy, per-runtime
variables, and the [Sentry data audit](docs/sentry-data-audit.md).

## Repository

| Path | Purpose |
| --- | --- |
| `frontend/` | Next.js web application |
| `backend/` | Express API, document processing, and database access |
| `word-addin/` | Microsoft Word task-pane add-in |
| `backend/schema.sql` | Complete schema for fresh databases |
| `backend/migrations/` | Dated migrations for existing deployments |
| `docker-compose.yml` | Local application and infrastructure stack |
| `docs/` | Development, deployment, testing, and feature guides |

## Documentation

- [Documentation index](docs/README.md)
- [Local development](docs/local-development.md)
- [Manual and production deployment](docs/deployment.md)
- [Troubleshooting](docs/troubleshooting.md)
- [MCP connectors](docs/connectors.md)
- [Google Workspace: Drive, Gmail, and Calendar](docs/google-workspace.md)
- [CourtListener integration](docs/courtlistener.md)
- [Microsoft Word add-in](word-addin/README.md)
- [Tamper-evident exports](docs/tamper-evident-exports.md)
- [Safe local testing](docs/safe-local-testing.md)
- [Preset contract templates and publisher credits](docs/preset-templates.md)
- [End-to-end testing and CI](docs/e2e-ci.md)
- [Contributing](CONTRIBUTING.md)
- [Open-source credits](CREDITS.md)
- [Security policy](SECURITY.md)

## System workflows

Mike's system assistant and tabular-review workflows are maintained in the
[`Open-Legal-Products/mike-workflows`](https://github.com/Open-Legal-Products/mike-workflows)
repository. See [Contributing](CONTRIBUTING.md#mike-workflows) for how they are
packaged and synchronized with this application.

## License

Mike is available under the [GNU Affero General Public License v3.0](LICENSE).
Bundled [public contract templates](docs/preset-templates.md#maintaining-the-catalog)
retain their publishers' separate licenses and notices.

## Mike 中国法

本 fork 增加中国大陆劳动争议类案研究工作流、限定范围的官方来源索引和关闭自助注册的家庭部署配置。流程参考 [Claude for Legal 中国法版](https://github.com/CSlawyer1985/claude-for-legal-ZH/tree/main/legal-research-cn)（Apache-2.0）。参见[部署说明](deploy/home/README.md)。

在项目的「证据目录」中可按编号、文件名和标注搜索，筛选待补材料、待标注项及异常原件。输入 `#12` 可直接查证据 12。打开原件后可在当前结果中逐件核对和编辑标注。

「导出证据」默认预选当前结果，保留入卷编号和版本。对外版 Word 收录文件名、位置与证明事项，团队版另含待补备注及需登录的原件链接。勾选「同时打包原件」会在 ZIP 内附上带编号的入卷文件，文件内已有的批注和修订随原件保留。每包最多 200 件、原件总计最多 2 GB。选中条目有变动时请先刷新复核。

项目编辑者可从「案件研判」勾选入卷版本、填写办案重点，粘贴文书或选择案卷文件。
「本地核对文书」按本案证据编号、带条号的法规引用、简单人民币等式和无效日期逐项核对。可填写法规时点，展开候选版本原文和官方出处。此操作仅使用本地服务。
「开始 AI 研判」将所选材料交给项目可用的模型，生成时间轴、争议焦点和文书复核意见。引文按选定版本匹配，能唯一定位的 PDF 引文直接链接对应页，图像识读和未匹配引文需人工核实。
报告可下载为内部 Word，点「存入案卷」后项目成员可在案卷文件中查阅。

「证据目录 → 已存报告」可重开案卷内的研判、核对报告，核对原件链接和待补编号，查看存入后新增或更新的证据。改过文件名的报告可以从其他 Word 文件中选择。沿用证据时只预选仍可用的原件并带入原法规时点，开始研判前可调整选择。

「核对法条」从报告正文提取明确写出的法规名称和条号，在资料库中按原法规时点和当前版本分别查询，展示原文、施行日期和官方出处。未指定时点的报告只查资料库当前版本。修法后条号可能调整，需复核条文对应关系和过渡规定。每次检查前 24 万字符内的前 80 项法条引用。

「版本对照」可比较两份入卷材料，或将入卷文件与案卷中的当前版本对照。可筛选数字、中文大写金额和常见金额或期限单位的变化，复制差异并回到 PDF 原文页码。照片、文字层不全的 PDF 和正文超过 16 万字符的文件可直接对看原件。报告核对和版本对照均在本地完成。
