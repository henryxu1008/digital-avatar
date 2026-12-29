# 自托管教学依赖的启动与恢复

[依赖 Compose 文件](../deploy/compose.dependencies.yaml)只用于明确选择单机自托管的环境。已有托管 PostgreSQL、Redis REST 或独立运维方案的站点继续沿用原配置。它只管理 PostgreSQL 16、Redis 7 和 [Serverless Redis HTTP](https://github.com/hiett/serverless-redis-http)。Web 与执行服务仍由 systemd 管理，数据库迁移、名单导入、数据迁入和切流均需单独操作。

## 首次启用

1. 使用运行 Linux 容器的本机 Docker Engine 和支持 `up --wait` 的 Compose。确认引擎具备所需的开机启动条件。优先使用 Engine 28 或更新版本，较旧引擎存在[同网段访问回环映射端口的风险](https://docs.docker.com/engine/network/port-publishing/)。核对宿主机防火墙及 Docker 管理权限。
2. 为该环境选择固定、独占的 Compose 项目名。首次创建前检查 Docker 上没有该名称的项目、容器、网络或卷。下文用 `school-deps` 举例。两个专用卷是 `school-deps_postgres_data` 和 `school-deps_redis_data`。已有数据必须先[备份并隔离恢复](teaching-recovery.md)，禁止把在用的卷挂给新实例。换项目名会得到另一组卷，看到空库时先核对项目和挂载，暂停所有写入。
3. 在仓库外准备仅管理员可读的 `/etc/digital-avatar/dependencies.env`。下列前三个值分别使用独立生成的 32 字节随机数，编码为 64 个十六进制字符。文件中填写实际值，空值会使 Compose 拒绝启动。宿主机环境中同名变量优先，启动前检查并清除旧值。完整的 `compose config`、容器检查信息和日志可能包含凭据，不要对外发送。

```dotenv
DA_POSTGRES_PASSWORD=
DA_REDIS_PASSWORD=
DA_REDIS_HTTP_TOKEN=
DA_POSTGRES_PORT=15432
DA_REDIS_HTTP_PORT=18080
```

在版本固定的项目根目录执行。先核对目标和已审核的镜像。PostgreSQL 和 Redis 沿用项目测试的主版本标签，发布时记录实际镜像摘要并保留旧镜像。HTTP 适配器按摘要固定，更新前重新做下方演练。首次使用时仅在确认需要下载镜像的环境执行 `deps pull`。

```sh
deps() {
  docker compose --project-name school-deps \
    --env-file /etc/digital-avatar/dependencies.env \
    --file deploy/compose.dependencies.yaml "$@"
}
deps config --quiet &&
  deps up --wait --wait-timeout 120 --pull never &&
  deps ps
```

| 依赖 | 连接与验收 |
| --- | --- |
| PostgreSQL | 本机默认 `127.0.0.1:15432`，初始库 `teaching`。探针经 TCP 验证引导账号并查询 `SELECT 1`。`DA_POSTGRES_PASSWORD` 只在初始化空卷时设置 `postgres` 口令。修改环境文件不能轮换旧库口令。另行准备受限的应用账号和迁移权限，按[教学服务部署](teaching-data-service.md)配置 `TEACHING_DATABASE_URL`。 |
| Redis | 只在项目内部网络提供原生端口，探针使用口令执行 `PING`。开启 [AOF 并在每批写入后同步落盘](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)，需要验收磁盘延迟、容量和内存上限。禁止用淘汰策略清理钱包或回执。 |
| Redis HTTP | 默认 `127.0.0.1:18080`。适配器在 Redis 健康后启动，探针携令牌通过 HTTP POST 执行 `PING` 并检查 `PONG`。生产 Web 要求 HTTPS，应在受控私网入口使用可信证书反向代理到这个回环地址，保留 Authorization 和请求体，限制为授权服务访问。`SKILL_REDIS_URL` 填该 HTTPS 地址，`SKILL_REDIS_TOKEN` 与 `DA_REDIS_HTTP_TOKEN` 一致。不要向浏览器开放此入口。 |

启动应用前按[生产部署说明](production-deployment.md)核对配置、迁移、校方名单、钱包与服务权限。依赖全部健康后仍需检查 Web 和执行服务的 `/readyz`，再用合成数据验收读写。现有服务不会在本文件启动时自行改用新依赖。

## 退出、卡死和回滚

- 三个容器使用 [`unless-stopped`](https://docs.docker.com/engine/containers/start-containers-automatically/)。正常启动后进程意外退出或 Docker 引擎重新启动时，由引擎尝试拉起。主动执行 `deps stop` 后会保持停机。恢复时重新执行上述 `deps up` 命令并检查健康状态。
- [Compose 的启动顺序](https://docs.docker.com/compose/how-tos/startup-order/)仅约束编排启动。引擎重启后各依赖可能并发恢复。进程卡死而健康检查失败时，`unhealthy` 本身不会触发重启。保持业务入口停流，先检查 `deps ps`、受控日志、磁盘、卷挂载和认证。排除故障后只重启受影响的服务，重新验收数据和就绪探针。
- `deps down` 会移除容器和项目网络，保留命名卷，随后需重新执行 `deps up`。生产卷禁止使用 `down -v` 或卷清理命令。单机持久卷无法覆盖磁盘损坏、误删和跨库一致性。按[教学恢复流程](teaching-recovery.md)保存同一停写点的 PostgreSQL、Redis、文件和配置，明确保留期与恢复验证。
- 回退镜像前先停写并核对持久化格式及应用版本。禁止直接用旧大版本打开新数据目录。已有新增写入时需另存当前现场，恢复到独立卷，核对增量和账本回执后再决定切换。禁止仅靠重启或切换项目名回滚数据。

## 恢复日志和积压

Web 进程在监听启动时和每 60 秒尝试恢复各项已启用的服务。实验终验通过也会触发奖励处理。每个组件合并并发调用。可从 Web 标准输出和错误输出采集单行 JSON，按实例、`component` 和 UTC `time` 排序。多实例看到同一队列，不要把各实例的待办数相加。日志不带学校或学生编号、正文、余额、模型输入、原始异常或连接参数。公共探针仅返回服务状态。

| 组件 | 观测项 | 处置 |
| --- | --- | --- |
| `course-chat` | 每轮扫描一页，用 Redis `HLEN` 读确认后的整个待投递哈希。空页也可能有积压 | 检查 Redis HTTP、哈希命令权限和 PostgreSQL 写入。只有保存答疑与回执的事务完成后才删除待办 |
| `experiment-rewards` | 每轮最多领取 100 条。按签发方统计全部未入账记录，含其他进程正在处理的记录。`insufficient` 表示本轮资金不足 | 先核对付款方余额和结算账本。保留原奖励编号，禁止重复发放或手工改为已到账 |
| `studio` | `pending` 为等待数加延迟数。`active` 是执行中数量。`retainedFailed` 为队列保留的失败执行次数，可能含已经重试成功的旧执行 | 检查暂停状态、PostgreSQL 和[工作进程](studio-batch.md#工作进程异常退出)。不要按失败执行数批量重发请求 |
| `teaching` | 教学服务初始化或数据库连接事件 | 检查数据库状态、运行账号和迁移版本，再核对各组件恢复情况 |

正常采样记录 `snapshot`，相同正常状态最多每 5 分钟一条。出现 `backlog` 或 `paused` 后，检查每分钟的变化。答疑、奖励的 `processed` 只统计本轮确认数，`failed` 可用 `redisFailed`、`postgresFailed`、`invalid` 区分失败阶段。各项都是采样值，不能据此计算累计收入或发放量。

`unavailable` 带有 `dependency` 和受限的 `code`，积压量未知。相同来源和错误码在同一故障内 30 秒限报一次。`LOOP_EXIT` 表示消费或监听循环意外正常返回。恢复后仍有待办时先看 `backlog` 或 `paused`，恢复正常时记录 `recovered`。若连续多轮待办增加且没有处理进展，或长期收不到应有的采样，核对进程、日志采集、`/readyz` 和依赖服务。没有新告警无法单独证明业务成功。

## 独立故障回归

本机需预先具备三个镜像。在项目根目录运行以下命令。默认只检查配置结构，显式启用后才访问 Docker。

```sh
RUN_DEPENDENCY_RECOVERY=1 node --experimental-strip-types --test tests/dependency-recovery.test.mjs
```

默认由 Docker 分配测试网段。若本机默认地址池耗尽，可在确认与宿主机、VPN、容器网络和其他路由均无重叠后，单独为本次命令设置 `DA_TEST_SUBNET`，只允许 `10.x.x.0/24` 的空闲网段。此变量仅用于测试，部署模板沿用 Docker 的网络分配方式。

测试自行生成口令、项目名、所有权标签和回环端口。它在临时数据库迁移并写入合成待办，逐个终止专用容器内的服务进程，检查同一容器的重启次数、健康状态和暂停标记。测试显式解除自己设置的暂停并调用恢复入口，检查一份答疑回执、一笔通过 Redis HTTP 执行 Lua 结算的奖励和一次模拟模型调用。另有[定时器回归](../tests/studio-supervision.test.mjs)检查无浏览器访问时的工作进程替换。

清理前核对项目及本次测试标签。若运行器被强制终止，请按测试输出的项目名核查遗留资源并确认所有权，切勿批量清理。该测试不重启共享 Docker 引擎，不验收宿主机开机、HTTPS 代理、整站业务或灾备恢复。
