# 教学库备份、升级与版本回滚

**迁移 038 后请先核对原件存储。** 默认 PostgreSQL 模式下，教学库备份同时保留分片字节、摘要和原件清单。若 `teaching.resource_files` 存在 `backend <> 'pg'` 的在用记录，单独的 `pg_dump` 与数据库检查点仅覆盖这些外部原件的清单。请按[联合备份与隔离恢复](pilot-recovery.md#教学原件的备份范围)把外部原件和数据库放入同一停写批次，确认还原库可下载后再评估切换。

适用于自托管 PostgreSQL 教学服务。以下示例使用 PostgreSQL 16、Linux 和本项目的 Node 管理命令。所有示例库名和路径都需替换。先在隔离环境演练，管理命令不会替你切换路由或停掉工作进程。

## 先确定恢复点

041–042 升级后，核对会话、成员、消息、任务及事件序号、请求回执、Studio 模板、作品版本、引文与复习状态。按[会话恢复步骤](unified-backend-p3.md#部署和恢复)同时核对同一冻结批次的 Redis 交付记录、积分流水和 PostgreSQL 的调用记录。离线副本保持新派发关闭，禁止用重发模型请求来重建缺失消息。

1. 记录旧版和目标版的提交号、构建标记、迁移清单、配置版本、密钥引用以及实际启用的服务。保存能运行的旧应用和依赖。确认允许丢失的数据范围、最长恢复时间、负责核对的人和停止切换的条件。
2. 暂停新写入、付费请求及自动派发。核清进行中的提交、模型请求、积分预留、待同步答疑和任务。停掉所有写入方及消费者，包含定时恢复任务。**从源库检查点开始到切换决定前保持停写。** PostgreSQL 的只读快照无法冻结序列、其他连接或 Redis。
3. 同一停写点保全 PostgreSQL 全库、角色和授权、Redis 钱包与回执、启用的 SQLite、文件和外部对象。单独保管密钥和访问权限。教学库内可能有 BullMQ 队列，不能只导出 `teaching`。归档和校验文件放在受控、加密、独立留存的位置，避免写入仓库。

## 备份与隔离恢复

使用可信的 `pg_dump`、`pg_restore`、`createdb`、`sha256sum` 和 `cmp`。原生工具从常规 libpq 环境读取主机、端口、账号及受保护的凭据文件。Node 命令独立读取 `TEACHING_DATABASE_URL`。每次换主机或数据库都要核对这两组连接设置。不要把密钥放入命令行、日志或检查点。

在源库环境执行下列命令。先准备仅管理员可访问的父目录，归档子目录和检查点文件必须尚未存在。

```sh
npm run teaching:checkpoint -- /srv/recovery/pre.json
sh deploy/teaching-archive.sh backup school_live /srv/recovery/source
npm run teaching:verify -- /srv/recovery/pre.json
```

将归档及检查点传到隔离恢复环境，提前准备相同的角色和扩展。只恢复可信来源的归档，SHA-256 只能发现内容变化。脚本保留所有者和授权，校验归档后才从 `template0` 建新库，在单个事务中恢复。使用新的简单库名，既有目录或目标库会使操作失败。失败现场会保留，排查后使用另一个新名称重试。

```sh
sh deploy/teaching-archive.sh restore school_candidate /srv/recovery/source
sh deploy/teaching-archive.sh restore school_rollback /srv/recovery/source
```

分别在两个还原库上运行 `npm run teaching:verify -- /srv/recovery/pre.json`。用旧版应用在单独的演练副本验收旧库，保护待回滚库免受后台恢复、测试写入或计费影响。

### 已有单独的旧版 dump

早期试点的单个 `.dump` 没有配套检查点。先核对可信来源、原始散列和 PostgreSQL 版本，保留只读原档。不要补造历史校验文件。在断网、没有在用服务的临时 PostgreSQL 中，用预先准备好的低权限所有者还原到全新库。以下命令须在创建成功后才继续，任何一步失败都要停止。

```sh
pg_restore --list /mnt/readonly/legacy.dump >/dev/null &&
  createdb -T template0 -O recovery_owner school_recovered &&
  pg_restore --single-transaction --exit-on-error --role=recovery_owner \
    --no-owner --no-privileges -d school_recovered /mnt/readonly/legacy.dump
```

上述隔离演练跳过旧角色和 ACL，不能据此确认生产权限。将 `school_recovered` 作为只读核对基线，检查迁移历史、业务记录和关联数据，再从“备份与隔离恢复”开始，另建升级候选库。此时只能证明从还原结果开始的数据一致性。最早试点的 010 与正式版 010 摘要不同，缺少对应旧发布包时，不得将正式版 010 作为它的回滚应用。

## 升级候选库

将 Node 的 `TEACHING_DATABASE_URL` 指向 `school_candidate`，并按目标配置设置 `STUDIO_BATCH_ENABLED`。使用目标版本的源码和依赖。

```sh
npm run teaching:upgrade -- /srv/recovery/pre.json /srv/recovery/pair.json
npm run teaching:verify -- /srv/recovery/pair.json
```

`upgrade` 拒绝与源库同名的目标，先逐项匹配源库检查点，再复用 `teaching:migrate` 的迁移逻辑，保存升级前后的配对检查点。它不会自动导入名单。教学迁移共用事务和咨询锁。启用 Studio 后，BullMQ 迁移在教学事务提交后单独执行。任何一步失败都不能切流，尤其不能把空的或不完整的输出文件当成成功凭证。保留失败副本，从原归档重新恢复。

检查点包含用户表的行数与内容摘要、逻辑结构摘要、序列定义和 `last_value`、`is_called`。按行摘要排序、分批读取，会全表扫描并使用数据库临时空间，应在演练中测量耗时。请使用能读取全部数据和序列的受控账号。校验不能覆盖跨库角色、全部权限策略、外部数据或队列实际消费能力。不同 PostgreSQL 大版本输出的目录定义可能不同，出现差异应先人工核对。

在演练副本核对名单版本、题库公开历史、学生可见范围、教师私有答案、成绩和请求回执。用非真实数据演练重复提交、切换后的新增作答以及失败恢复。验收正式候选库时检查 `/readyz` 和配套服务，保证同一时刻只有一组消费者。若已经启动写入方或导入了名单，按下方新增写入流程处理。

## 回滚判定

再次停写。将 `TEACHING_DATABASE_URL` 指向升级后的库，将 `TEACHING_ROLLBACK_DATABASE_URL` 指向从原归档恢复的旧版库，保持两个库名不同。在新版本的管理目录运行下列命令。第二个路径必须来自准备回滚的实际旧版发布包。不要从新版本截取文件或修改脚本拼出兼容清单。

```sh
npm run teaching:rollback-check -- /srv/recovery/pair.json /opt/previous/server/teaching/migrations
```

- **旧版迁移清单与两侧数据均匹配。** 用实际运行账号核对所需的表、序列和队列权限，并核对同一恢复点的 Redis、账本、文件和配置。确认旧应用可以读取旧库后再切回整套旧版本，保留新版库。即使是同名的 010 也必须匹配原始版本。
- **任一侧有差异。** 停止直接回切。以新目录再次备份当前库及配套状态，独立恢复并核对。按学校、请求编号、提交版本、积分预留及回执逐笔核对增量。优先向前修复。需要回退时，先在隔离环境完成可验证的数据转换和补录，不能把旧格式无法表达的答卷静默丢弃。禁止通过重新生成基线掩盖增量。

例如 005 能读取原来发布的 86.5 分，但无法完整表示新版计算题的作答与判分。还原 005 时，切换后新增的作答只能从保留的新版库恢复。不要把旧程序直接连到新版库。

## 010 兼容范围

试点备份的 010 使用 `alert_interventions_by_student`，只索引有干预项的记录。正式版使用 `alert_chain_by_student`，包含干预和复盘并覆盖 `item_id`。两份脚本的规范化摘要分别为

- 试点版 `73b10ba1f356fb1c12c94775c6b44d4591e3cc59c590d48d0971cf36addb3242`
- 正式版 `c89b6cf4735243e3ab9014eb23a156d52280f8b29bdd9328d522a220bc17b47d`

迁移器按发布清单顺序逐行核验，保留历史上的 007 空号。仅精确匹配的试点 010 末版和旧索引、关键列及约束通过检查后，才能经 020 转换。正式版保留其现有索引。原始 010 的文件名、摘要和安装时间保持不变，转换记录写入 `teaching.migration_conversions`。应用账号需要能读取这张表。就绪检查会核对迁移历史、最终索引和转换记录。遇到其他摘要、缺失版本、额外版本或结构漂移时，保留现场并核对源版本，禁止手工补写迁移记录。

运行 `npm run test:recovery` 可在临时 PostgreSQL 容器复验上述流程。测试不依赖本地试点备份或生产连接。
