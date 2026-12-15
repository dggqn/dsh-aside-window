# DSH 旁问窗口

[![CI](https://github.com/dggqn/dsh-aside-window/actions/workflows/ci.yml/badge.svg)](https://github.com/dggqn/dsh-aside-window/actions/workflows/ci.yml)

[English](README.md) | 中文

不打断主对话地问一个旁支问题：在对话里选中文字，点 **在侧边询问**，右侧栏就会开一个临时对话。它不会出现在左侧会话列表里，关掉标签页即归档（归档后在左栏视图选项的「全部对话（显示已归档）」里仍能找回）。

这是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）0.3.x 的插件。

## 功能

- **选区动作** —— 「在侧边询问」与宿主的「引用文本」并排，注册在 `conversation.chat.selection-actions`（宿主给浮动选区面板留的次要动作位），所以不会去抢浮层的唯一所有者。
- **页头入口** —— 会话标题旁的 **旁问** 按钮，不依赖选区，直接开一个空的旁问。
- **右侧栏里的真会话** —— 用插件私有的 `asidechat` 资源；刷新页面、拖动标签页、分栏都指向同一个会话。
- **默认不带上下文** —— 旁问不会继承主对话；选中的文字以引用节点带过去（与主对话输入框里的引用同款），草稿开头还有一行 `[旁问来源]`，写明来源会话的 id 和标题，模型据此知道这次旁问是从哪个会话开的，需要时可以按 id 去读来源会话的日志。
- **临时性** —— 旁问打开时隐藏它的左栏行；关闭标签页时归档该会话（还在跑的回合会停掉）。归档后的旁问不再隐藏：在左栏视图选项里切到「全部对话（显示已归档）」，点「取消归档」就能把它变回普通会话。
- **中英双语** —— 跟随 DSH 当前语言。

## 安装

在 DSH 里：**设置 → 插件 → 从 Git 仓库安装**，填

```
dggqn/dsh-aside-window
```

或完整仓库地址。插件声明了 `engines.dsh: ^0.3.0-rc.1`。

本地开发时，把这个目录以 bundle 形式链接进 profile（`link:<本目录绝对路径>`），DSH 会直接从工作树读取插件。

## 使用

1. 在任意对话里选中文字 —— 浮动条出现 **引用文本** 和 **在侧边询问**。
2. 点 **在侧边询问** —— 右侧栏开出「旁问」标签页，输入框里带着引用块。
3. 正常提问。旁问与主对话互不影响；右栏可以用 `Ctrl+\` 分栏，两边同时看。
4. 关掉标签页 —— 这条临时会话被归档，默认视图里不会再出现；想留下它，在左栏视图选项（滑块图标）里切到「全部对话（显示已归档）」再「取消归档」。

不需要带文字时，用页头按钮直接开一个空的旁问。

## 实现

- **Host 半** —— `src/index.ts` 只有一个空的 `apply()`，只负责把 bundle 挂进插件树。
- **客户端半** —— `src/client.ts` 注册：
  - `conversation.chat.selection-actions`（id `aside-window`）：选区浮层里的动作；
  - `conversation.session.header.actions`（id `aside-window-header`）：页头按钮；
  - `sidebar.right.pane.tab` 的 `asidechat` 类型；
  - `asidechat` 资源协议：取会话时声明 `facets: { conversation: true }` —— 没有它，宿主不会计算聊天数据，旁问正文会一直是空的；
  - 私有槽位 `aside.window`，在里面以 `embedded` 形态渲染共享的 `conversation.content` 工厂。
- **类型** —— `src/dsh-types.ts` 只声明插件用到的 DSH 客户端契约。插件刻意不依赖 `@deepseek-ai/*` 类型包：npm 上的公开版本与正在运行的 DSH 版本并不同步。

## 限制

- 宿主没有「不列出的普通会话」概念。旁问打开期间，插件把它的 id 记在 `localStorage`（`dsh.aside-window.hidden.v1`），再用一条针对 `[data-row-key="session:<id>"]` 的样式隐藏它的左栏行；关闭标签页时会把 id 从名单里删掉。左栏**搜索**结果是另一种行，遮不到 —— 开着的旁问仍可能被标题搜索命中。
- 关闭标签页只做归档，不删除会话日志：DSH 目前没有删除会话的接口。
- 旁问刻意不与主对话共享上下文。想让它分析主对话的某一部分，先选中那部分再发过去。

## 开发

```bash
npm install
npm run typecheck
npm run build      # src/ → lib/
npm test           # 对 lib/client.js 跑的离线冒烟测试
```

`lib/` 已提交，这样从仓库就能直接安装。改了 `src/` 之后要重新构建再让 DSH 重载：开发态按 `F12` 执行 `location.reload()`；正式版需要重启应用。浏览器控制台会打印 `[aside-window] client plugin active v1.3.0`。

## 许可

[MIT](LICENSE)
