# 单校试点候选包

本包用于隔离验收。收到包后先核实发送渠道、校方许可和独立提供的 ZIP 摘要。包内的清单、样例及同目录的校验文件均不能自行授权开放。未获书面确认前禁止连接学校系统、导入真实名单或替换在用版本。

## 校方收到的文件

- `school.bundle` 是无父历史的 Git 候选版本，可由 Git 在离线环境中还原。仅包含受控的构建源文件、运行和部署工具、说明、合成容量夹具及告警规则测试与回环演练脚本。开发历史、工作区、本地数据、安装依赖和真实回放材料不在交付范围。
- `manifest.json` 给出打包输入提交、独立发布提交、发布树、文件数、锁文件和各载荷的 SHA-256。用 `release` 标记部署与演练，`source` 供发布方与获批的 main 提交核对。新交付使用 `school-candidate-v2`。新版工具可复核历史 v1 包，历史包缺少告警演练配套文件，只用于归档追溯和回退核对。
- `site.example.json` 是已填入候选发布号的模拟模板。只在新的外部受控目录中复制和填写。独立保管私密参数。不要将示例的学校、期限或时限直接用于现场。
- 本说明提供开箱步骤。完整规程见克隆后的 `docs/pilot-delivery.md`。试点继续关闭付费模型和 Studio 后台生成。候选包不含 Linux 运行环境、npm 缓存、容器镜像、证书、外存及学校授权。

可选的 Studio 本机向量资源与教学材料不随本包分发。现场保持离线配置，勿从其他项目目录复制模型或在验收时下载。涉及可选模型的其他交付需另行核对许可、版本、容量和来源。

## 接收与还原

先在受控 Linux 主机使用独立渠道提供的 64 位 SHA-256 核对 ZIP。使用已有可信校验工具或在可信发布工具目录执行以下命令。不要从待验证的压缩包中执行代码。`ZIP`、`UNPACK` 和 `SOURCE` 使用绝对路径，解压目录和工具目录均使用全新、相互独立的路径。

```sh
set -euC
umask 077
: "${ZIP:?}" "${APPROVED_SHA256:?}" "${UNPACK:?}" "${SOURCE:?}"
test "$(sha256sum -- "$ZIP" | cut -d' ' -f1)" = "$APPROVED_SHA256"
mkdir -- "$UNPACK"
unzip -q "$ZIP" -d "$UNPACK"
git clone --branch pilot --single-branch --no-tags -- "$UNPACK/school.bundle" "$SOURCE"
git -C "$SOURCE" bundle verify "$UNPACK/school.bundle"
git -C "$SOURCE" fsck --strict
test "$(git -C "$SOURCE" rev-list --all --count)" = 1
git -C "$SOURCE" ls-files --error-unmatch docs/pilot-onsite.md tests/pilot-alerts.yml tests/pilot-alert-drill-loopback.mjs
git -C "$SOURCE" rev-parse HEAD 'HEAD^{tree}'
sha256sum "$SOURCE/package-lock.json"
```

独立复核人逐项对照清单和审批工单。确认目标 Node.js、npm、Git、镜像及离线依赖与目标架构匹配。若 npm 缓存不完整，请先在隔离准备主机使用同一份锁文件和获批软件源准备依赖，保留缓存的版本和交接记录。不要在正式主机临时联网补依赖。执行以下命令前先确认目录不在用，`npm ci` 会重建安装依赖。

```sh
cd "$SOURCE"
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run --silent pilot:delivery -- check "$UNPACK/site.example.json"
```

还原后打开源码目录内的 `docs/pilot-delivery.md` 和 `docs/pilot-onsite.md`，按交付手册和现场验收单在独立候选目录完成安装、核验和恢复演练。工具目录和候选目录分开。先记录旧版本的发布号、配置号、安装摘要、冻结点和数据保管人。不要把新生成的文件直接覆盖到现有服务。升级后核对原目录，存在新写入时禁止直接切回旧数据库。完成授权、实机容量、撤权、通知、备份和退出验收，再提交学校独立审核。

## 发布方冻结流程

先将已经审查的精确输入保存在独立干净的 Git 检出。不要在有其他线程改动的工作目录运行打包。使用批准的完整输入提交，按下列顺序创建和复核。命令仅写入新的交付目录，不操作发布分支。复核摘要须来自独立批准的记录。

```sh
npm run --silent pilot:freeze -- create "$INPUT_COMMIT" "$NEW_PACKAGE_DIR"
npm run --silent pilot:freeze -- verify "$NEW_PACKAGE_DIR/school-pilot.zip" "$APPROVED_SHA256"
npm run --silent pilot:freeze -- trace "$NEW_PACKAGE_DIR/school-pilot.zip" "$APPROVED_SHA256" "$INPUT_COMMIT"
```

发布方在独立归档中保留完整输入提交、父提交、源码树、已审查的 Studio 提交和验收记录。使用 Git bundle 封存指定引用并从新目录还原，执行 `git fsck --strict`。仅归档经过确认的源码引用，开发历史和内部证据留在受控位置。仍在编辑的 Studio 快照只能作为内部联合演练版本。正式交接前核实实际提交的来源，重新生成并验收候选。

`verify` 在接收侧验证独立摘要、载荷和单一发布历史。`trace` 在发布方干净的输入检出执行。它用单独指定的源码提交重建受控文件树，核对发布提交、锁文件、开箱说明和模板，回传源码树与直接父提交。输入提交从审批记录取得，不能直接采信包内自述。两种核对均不会批准试点。Git 压缩方式可能不同，交接时始终以实际批准的 ZIP 摘要为准。

首次封存后，使用交付包重新克隆、构建、校验服务和运行隔离演练，归档验收记录并人工复核清单。任何代码、锁文件或交付资料变化均需生成新候选和重新验收。每一次真实站点验收还需单独填写现场清单，不得把上一次批准或模拟审批迁移至新站点。
