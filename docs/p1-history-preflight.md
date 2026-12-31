# P1-6 历史资料只读预检（候选范围，不是迁移）

适用范围：本机旧知识库、私人音色、记忆、旧访客资料。060 是空表迁移，共享状态初始化记录不能证明历史资料已迁移；旧访客订单 `visitor:…` 与市场身份 `visitor-…` 不能通过昵称、手机号、相似 ID 或浏览器验证标志合并。参见 [P1 业务实现](platform-audit-20261230/p1-implementation.md)、[记忆与声音](platform-audit-20261230/p1-memory-voice.md)、[原分身清单与导出](unified-backend-p01.md)。`server/shared-import.mjs` 和 `server/payment-import.mjs` 的 dry-run 仍接触目标库事务；本命令不同，不连接 SQLite、PostgreSQL、Redis、对象存储或模型服务，也没有 `--apply`。

## 输入与权威边界

1. 仅可由获授权的原资料保管人，从已停写、独立复制、已检查并封存的本地快照准备清单。不要传入线上存储、浏览器用户目录、共享运行目录、活动 SQLite、网络盘或原路径。SQLite 原来源必须先在单独流程完成一致性备份及 checkpoint；本程序不会执行 checkpoint，也不从 SQLite 自行提取归属。任何 WAL/journal/SHM 文件（即使 0 字节）均视为未完成预检。文件的名称、原件、证明、账户及散列都是私有的，须留在授权副本，不随汇总分享。
2. 输入目录为独立本地绝对路径，直接包含 `manifest.json` 和封存后每个资料条目的一个数据文件及一个证明文件。不得混入子目录、活动文件或额外未声明文件；未列出的目录项单独计为未知隔离。文件名为最多 120 字符的 ASCII 简单文件名，不允许路径分隔、设备名、链接、硬链接、绝对路径或 Windows 数据流。检查文件本身身份、大小、修改状态及实际字节 SHA-256，不使用文件名或散列推断归属。
3. `manifest.json` 是由保管人审核后的**紧凑 UTF-8 JSON**（使用 `JSON.stringify` 生成，不额外格式化或加换行，重复字段会拒绝），不超过 2 MiB，最多 10,000 个条目，不能空白。保管人须通过独立可信渠道交付该文件的准确 SHA-256，并明确唯一源签发者、受众；操作员需从已有权威配置核对二者，而非从同一份未经核实的清单自取。程序校验实际字节与独立 pin 一致。pin 不是数字签名或来源真实性证明，无法替代保管人及学校的授权核对。
4. 一条 `entry` 代表一个独立、已确认的源资料归属单元，不能用一个未经拆分的混合账户数据库代表单一所有者。档案种类如下：`knowledge`/`knowledge-export`（知识库清点与授权原件）、`voice`/`voice-export`（私人声音引用/选择）、`memory`/`memory-export`（有归属的记忆元数据与正文）、`visitor`/`legacy-visitor-export`（旧访客来源资料，保持原标识）。原格式识别和生成逐条离线导出属于上游保管人的受控流程；本工具不解析资料正文，不声称识别任意 SQLite、IndexedDB、音频或未定义档案内部结构。
5. `source` 须填写原系统中精确的 `issuer`、`audience`、`record`（源记录标识）和 `owner`（原归属主体的稳定标识）；非空，无空白。`ownership` 只接受恰好一份独立来源证明，声明完全相同的四个字段，且其证明文件实际字节散列与独立 pin 覆盖的声明一致。知识/音色/记忆的 `kind` 为 `source-owner-record`；访客须是原站点的 `legacy-visitor-source-record`，证明原身份而不是新身份映射。无所有者、无法证明、跨域、多个声明、与原标识冲突或证明摘要不匹配均隔离。证明不得使用凭据、录音、正文、昵称、手机号或相似 ID 作为归属推断依据。资料本身不可充当自己的归属证明文件。
6. `checkpoint.offline` 和 `checkpoint.checkpointed` 均必须为 `true`，仅由已执行该操作的保管人声明。不满足时隔离；程序同时检测 sidecar 和读取期间变化。声明不替代实际停写。源端保管人须保持快照不可变直到全部核对完成；文件读前读后及最终复核是变更探测，不是运行环境文件锁或历史真实性认证。

以下为结构示意（仅合成标识，两个散列为占位符，不可用于运行；真正清单通过 `JSON.stringify` 生成紧凑 JSON）：

```json
{
  "format": "digital-avatar-history-preflight-v1",
  "issuer": "synthetic-issuer",
  "audience": "synthetic-audience",
  "entries": [
    {
      "category": "knowledge",
      "format": "knowledge-export",
      "archive": "sample.bin",
      "sha256": "<actual 64-character lowercase hex SHA-256>",
      "checkpoint": { "offline": true, "checkpointed": true },
      "source": { "issuer": "synthetic-issuer", "audience": "synthetic-audience", "record": "record-1", "owner": "owner-1" },
      "ownership": [
        {
          "kind": "source-owner-record",
          "issuer": "synthetic-issuer", "audience": "synthetic-audience", "record": "record-1", "owner": "owner-1",
          "file": "sample-evidence.bin", "sha256": "<actual 64-character lowercase hex SHA-256>"
        }
      ]
    }
  ]
}
```

## 运行与结果

在项目目录运行（示例仅用合成路径、身份和 independently received pin 的占位符）：

```powershell
node scripts/p1-history-preflight.mjs --directory "C:\offline\synthetic-fixture" --manifest-sha256 "<independent-pin>" --issuer synthetic-issuer --audience synthetic-audience
node --test tests/p1-history-preflight.test.mjs
```

- 退出码 `0`：所有声明归属单元的结构及文件实际字节一致、未发现阻塞；**只可进入人工复核**。`ready` 仅表示本次预检通过，不表示可执行导入、可恢复同意、可访问正文、可用音色或账户合并已获批准。
- 退出码 `2`：存在隔离归属单元或未知未列出目录项；所有碰撞成员都隔离，不保留所谓“第一个有效”记录。重复判据包括档案名（不区分大小写）、同一类同一身份域的源记录标识、声明及已读实际档案摘要；复用证明文件/证明摘要按归属歧义处理。同一数据和证明文件相互复用也隔离。不能将摘要相同的候选自动合并。
- 退出码 `1`：输入、清单摘要、身份域、目录状态、权威格式或读取存在全局阻塞，不能判断归属单元。报告仅含固定类别/原因及数量。

`total`、`eligible`、`quarantined` 统计清单归属单元和未知目录项，不是旧库真实行数、文件内部对象数量，也不代表原站点数据完整。各类别数量相加等于总数；同一单元可对应多个原因，原因数量不可相加作为隔离总量。全局 `reasons` 非空时本次无法完成清点。程序不会输出路径、散列、原始 ID、证据内容、联系方式、凭据、数据原件或错误堆栈。归属不明、重复、声明未 checkpoint 或证明读取失败时不打开资料原件。对符合结构与归属声明的证据和原件进行只读流式字节散列，不复制、不解析正文、不创建任何记录；测试以临时合成夹具执行。

## 后续人工关口

保留原数据、原始身份与账务，不返回可执行的迁移映射。核查历史记忆同意的撤回/有效期、声音来源与供应商账号关系、知识授权/缺失文件、访客原交易及账户证明；预检通过不能自动恢复这些权限，不能结算、将不同访客身份归并、重新激活供应商音色或直接切换共享模式。实际迁移、核账、恢复、生产启用均需独立授权、检查点及可回退方案。当前测试不读取生产数据、不进行真实导入或外部调用。
