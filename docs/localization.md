# 界面语言维护

语言切换影响平台界面。课程名称、账号姓名、用户输入、模型标识及文件内容保留原文。

## 开发约定

- 新增界面文案应提供中英文，复用 `translate` 的词条库（`src/i18n.ts`、`src/ui-translations.ts`）。
- 带数量、名称或金额的句子使用 `formatMessage` 和 `src/localized-messages.ts` 中的双语模板，避免拼接中文语序。
- 动态导航、选项标签、表格状态及校验提示在展示时调用 `translate`。选项的 value、权限键、业务状态和存储值保持稳定。
- Vite 插件处理 JSX 静态文案、部分条件文案、无障碍标签和常见确认提示。代码示例、输入内容和业务值应保持原样。无法自动处理的动态文案需显式翻译。

## 检查

运行 `npm run check:localization` 检查新增静态界面词条。现有未翻译词条保存在指纹基线中，严格检查模型分配相关组件。CI 使用 `--changed` 检查本次变更的界面文件，避免其他分支继承的历史词条阻塞发布。使用 `node tests/localization-audit.mjs --report` 查看待补词条。修复后可删除对应基线指纹，避免重新引入。

运行 `node --experimental-strip-types tests/model-localization-browser.mjs` 验证模型分配页面的中英文切换、各标签、白名单及检查弹窗。运行 `node --experimental-strip-types --test tests/localization.test.mjs` 验证转换不会修改选项值及业务标识。

排查运行时动态文案时，可在浏览器控制台设置 `localStorage.setItem('digital-avatar-i18n-audit','1')`，切到英文并访问页面。控制台会记录未匹配的翻译请求。排查完成后删除该设置。此模式仅用于开发环境，日志可能包含动态内容。

静态检查无法覆盖所有动态组合、后端返回内容和用户数据。上线前仍需按角色走查相关页面、弹窗、提示和异常状态。现有基线代表待处理的翻译，需逐步补齐。
