# Mike 中国法 · 家庭服务器部署

部署使用专用 Linux amd64 来宾和 Docker Compose 2.24.4 或更新版本。工作流随
`sakurawztlt/mike-cn` 的发布提交版本化，部署时同步和当前镜像匹配的目录。

首次启动前在来宾的 `/etc/mike-cn/runtime.env` 配置私有数据库密码、JWT 签名
密钥及对应 Supabase anon/service_role JWT、对象存储凭据和下载、密钥加密所需
的两个独立签名密钥。用随机十六进制值生成这些秘密。设置
`NODE_ENV=production`、公开的 HTTPS `FRONTEND_URL`、
`API_PUBLIC_URL=<FRONTEND_URL>/api` 和
`R2_PUBLIC_ENDPOINT_URL=<FRONTEND_URL>`。前端入口代理必须保留 Host，并为
流式回复禁用响应缓冲。隧道只连接来宾的回环端口 18080，并通过
`X-Forwarded-Proto` 传递访问者使用的协议，使 HTTP 链接跳转到同域的 HTTPS。
签名对象请求由同域的 `/mike/` 路径转给内部对象存储。

模型由 `MIKE_MODEL_CONFIG_JSON` 声明，通过 `apiKeyEnv` 引用私有文件中的
令牌。参考 [配置格式](../../docs/configured-models.md)。禁止把部署环境文件、
模型令牌、管理员密码和案卷写入这个公开仓库。

应用 API 和 GoTrue 两侧均关闭自助注册，首次安装也不会开启面向访客的建号流程。
用仅容器内可访问的 Supabase 管理 API 创建第一个已确认的邮箱账户。容器
服务单元及 `update.sh` 由管理员安装。开启定时器后只拉取这个仓库的
`main`，为新提交构建镜像，检查鉴权配置后记录上线版本。构建失败时保留当前
服务。更新启动失败时尝试恢复上一个镜像版本，应用数据卷应独立备份。

发布检查也会在拉取代码前检查本机 `mike-cn-tunnel.service`。让该服务单独使用
回环端口 20241 作为 cloudflared 的指标端口。默认每 90 秒检查一次，同一进程的
`/ready` 持续返回 503 至少 150 秒时，尝试重新连接该服务。成功响应、端口归属
不符或探测失败会清除计时。手动停用的隧道保持停用。更新时需把审阅后的
`update.sh` 安装到 `/usr/local/lib/mike-cn/`，定时器使用该安装副本。

## 中国法资料库

首次运行 `npm run prepare:cn-legal --prefix backend` 生成中国法只读 SQLite 库，
默认路径为 `~/.local/share/mike-cn/legal.sqlite`。也可以在 `--` 后指定输出路径，
以及已下载的快照归档文件。后端用 `MIKE_CN_LEGAL_DB` 读取自定义位置。家庭容器首次部署前，
在来宾的 `/var/lib/mike-cn/legal-data/legal.sqlite` 放置已经校验的库文件。家庭 Compose
把这个目录只读挂载给后端，并配置相应的容器内路径。

运行 `npm run sync:cn-legal --prefix backend -- /path/to/legal.sqlite` 可更新已有资料库。
同步核查全国人大国家法律法规数据库的法律目录（含修改、废止决定），读取公开 Word 原件或带文本层的官方 PDF，同时更新司法部行政法规和最高法指导性案例。脚本在副本中写入，
保留旧法规正文和来源，校验后原子替换。后端下一次检索会读到新版，无需重启。
基础快照保留独立截止日期。界面分别显示人大目录与司法部核查日期、待核验的正文数和案例索引覆盖数。校订原件保留历史文本，修法决定以独立官方记录收录。

家庭定时任务为 `mike-cn-legal-sync.timer`，每天北京时间 04:15 检查。把 `sync-legal.sh`
安装到 `/usr/local/lib/mike-cn/`，与服务和定时器文件一同安装。需要先发布包含同步脚本的
后端镜像。定时任务使用已部署的镜像和同一把发布锁，给同步容器写权限，给应用容器保留只读挂载。
检查 `mike-cn-legal-sync.service` 的日志可查看本次读取和新增数量。

导入器核对 [chinalaw 法规快照](https://law.newcombmath.com/about/data.html) 的
归档校验值，仅导入带国家法律法规数据库出处的法规版本和条文。输出库内保留快照日期、
来源、校验值、许可和 NOTICE。更新使用新的已核验公开快照。导入器同时从
[最高法指导性案例栏目](https://www.court.gov.cn/fabu/gengduo/151.html)读取发布目录，
保留标题、发布日期和官方链接，同步核对编号后按裁判要点、案情及理由建立全文索引。首次建立全文索引可能需要较长时间，部署时请同步安装仓库内的 `mike-cn-legal-sync.service`。尚未入索引的条目仍可按编号打开官方发布页。发布目录内也有批次公告。
法规效力待核验的记录会保留状态。全量普通裁判文书检索可通过工作区连接器扩展。
