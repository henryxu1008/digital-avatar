# 分身声音设置

教师和学生可在「我的资源 → 我的声音库」录制、保存、重命名、试听和删除本人私人音色，也可在个人分身的「声音设置」中选择已保存的音色或录制新音色。私人音色归账号所有，可供本人多个分身复用，分身选择按账号及分身保存。删除分身保留声音库，删除库中音色会清除所有关联分身的该音色选择。本人分身对话测试及本人资源会话可手动使用所选音色朗读。未选择有效音色时，个人分身不提供朗读。资源广场其他用户不会自动获得私人音色。

管理员可在「资源与能力 → 声音库管理」配置渠道、密钥、开放范围、官方预制音色及积分费率。保存渠道后可获取官方音色并加入目录，也可手动填写音色 ID。保存后师生端重新进入声音设置即可读取。管理端可测试已保存的音色，测试不扣平台积分，供应商可能收费。停用服务后，师生仍可删除已有私人音色。管理员可查看最近 50 次配置变更的版本和操作人。

模型管理中启用百炼 `qwen-audio-3.1-tts-flash` 后，私人音色复刻能力默认开放，无需再单独开启开关；创建前仍由本人确认录音授权。其他语音渠道按其配置的克隆能力开放。

声音管理接口要求服务端签名会话包含 `voice:manage` 或 `*` 权限。页面菜单权限也需在管理员角色中授予「声音库管理」。配置密钥使用 `SKILL_CONFIG_ENCRYPTION_KEY` 加密保存，服务端需要持久化 `VOICE_DB`。首次从环境变量迁移到页面配置时需重新输入渠道密钥。已有私人音色时禁止直接切换渠道，需先处理已有音色。更换密钥须确认仍属于同一渠道账户。

## 服务端配置

使用 Node 22+ 的生产服务。静态 GitHub Pages 不能接收录音或运行声音服务，页面会提示未接入。生产登录必须签发现有技能网关使用的 `skill_session`，并配置 `SKILL_SESSION_SECRET`、`SKILL_SESSION_ISSUER`、`SKILL_SESSION_AUDIENCE`、`PLATFORM_ORIGIN` 及账户积分服务 Redis。浏览器需要 HTTPS 和麦克风权限。

- 页面支持 ElevenLabs 和兼容声音网关。未保存管理端配置时，继续读取环境变量。`VOICE_PROVIDER=elevenlabs` 使用 ElevenLabs 即时声音克隆及语音合成。另可配置兼容网关。
- `VOICE_GATEWAY_KEY` 是服务端渠道密钥，禁止写入前端。ElevenLabs 需要账号具备相应权限。要求额外验证的声音不会直接启用。
- `VOICE_DB` 为服务端持久化 SQLite 文件路径，目录应限制访问并备份。平台只保存所有者、分身、音色标识和选择，不保存原始录音。录音会发给所配置的供应商，供应商的保存和删除规则应由学校确认。
- `VOICE_PRESETS_JSON` 为管理员批准的音色列表，例如 `[{"id":"teaching-1","name":"教学音色","description":"清晰自然","providerId":"实际渠道音色标识"}]`。填写渠道账户可使用且已获授权的真实标识。空数组表示暂无预制音色。
- `VOICE_CLONE_POINTS` 和 `VOICE_PREVIEW_POINTS` 为每次成功生成私人音色及每次成功试听的积分，最多四位小数。服务端预留并结算账户积分，失败释放预留。管理员需结合渠道成本自行设定。
- 其他渠道设置 `VOICE_GATEWAY_URL`，使用 HTTPS 或本机 HTTP，遵循下述协议。

## 兼容网关协议

网关需验证服务端 Bearer 密钥，不应记录录音正文或密钥。所有请求均为 JSON。

| 请求 | 请求体 | 成功响应 |
| --- | --- | --- |
| POST /voices/clone | name、consent、mime、audioBase64 | voiceId |
| POST /speech | voiceId、text | mime（audio/wav 或 audio/mpeg）、audioBase64 |
| DELETE /voices/{voiceId} | 无 | 任意成功状态 |
| GET /voices | 无 | voices 数组，每项含 providerId、name、description |

服务端校验录音类型和 3 MB 上限。页面要求本人确认授权后才上传，声明不等同于声纹身份核验。部署方应根据学校隐私要求落实身份核验、未成年人授权、保留期限和供应商协议。

ElevenLabs 接口参考 [创建音色](https://elevenlabs.io/docs/api-reference/voices/ivc/create)、[语音合成](https://elevenlabs.io/docs/api-reference/text-to-speech/convert)及[删除音色](https://elevenlabs.io/docs/api-reference/voices/delete)。
