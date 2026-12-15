/**
 * 旁问插件的离线冒烟测试（只读，不连宿主）：
 * 用桩替代 Cordis 客户端上下文与 React，真实执行构建产物 lib/client.js 的 factory 与 apply，
 * 并走一遍「选中文字 → 点按钮 → 建会话 → 开右栏 tab → 写入引用块」的全链路。
 *
 * 用法：set ELECTRON_RUN_AS_NODE=1 && "%DSH_NODE_EXECUTABLE%" aside-window/smoke.mjs
 */
import { readFileSync } from 'node:fs'

const SRC = readFileSync(new URL('./lib/client.js', import.meta.url), 'utf8')

const lines = []
const failures = []
const pass = (message) => lines.push(`PASS ${message}`)
const fail = (message) => { lines.push(`FAIL ${message}`); failures.push(message) }

/* ---------- React 桩：apply 阶段不渲染；渲染冒烟只需要 createElement 等成员 ---------- */
const ReactStub = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  Fragment: 'Fragment',
  useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
  useEffect: () => {},
  useRef: (value) => ({ current: value }),
}

/* ---------- 上下文桩 ---------- */
const registrations = []
const effects = []
const dictionaries = {}
const stats = { created: [], retained: [], retainOptions: [], released: [], drafts: [], quoteNodes: [], openedResources: [], archived: [] }

/* ---------- 浏览器桩：样式表、本地存储 ---------- */
const styleElements = []
const documentStub = {
  querySelector: () => null,
  createElement: () => {
    const element = { textContent: '', remove() {} }
    element.setAttribute = (name, value) => { element[name] = value }
    return element
  },
  head: { append: (element) => { styleElements.push(element) } },
}
const storage = new Map()
const localStorageStub = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => { storage.set(key, value) },
  removeItem: (key) => { storage.delete(key) },
}

function makeCtx() {
  const sessionId = 'session-1'
  const conversations = {
    input: {
      for(_actx) {
        return {
          insertQuote(text) {
            stats.quoteNodes.push(text)
            return true
          },
        }
      },
      requestDraftInitialization(_binding, options) {
        stats.drafts.push(options)
        return 'applied'
      },
    },
  }
  const ctx = {
    effect(fn, label) {
      effects.push(label)
      const dispose = fn()
      return () => { if (typeof dispose === 'function') dispose() }
    },
    get: (name) => services[name],
    on: () => () => {},
    slots: {
      inject: (owner, callback) => callback(),
      register(spec, component) {
        registrations.push({ kind: 'slot', spec, component })
        return () => {}
      },
    },
    resources: {
      register(provider) { registrations.push({ kind: 'resource', provider }); return () => {} },
      pin() {},
      source() { return { getSnapshot: () => ({ status: 'none', value: undefined, failure: undefined }), subscribe: () => () => {} } },
    },
    sidebarRightTabs: {
      register(definition) { registrations.push({ kind: 'tabType', definition }); return () => {} },
    },
    sidebarRight: {
      openResource(address, options) {
        stats.openedResources.push({ address, options })
        registrations.push({ kind: 'openResource', address, options })
      },
      openTab() {},
    },
    sessions: {
      list: {
        getSnapshot: () => ({
          byId: {
            'session-0': { id: 'session-0', blank: false, title: '主对话会话', retainedBy: { mainView: 1 } },
            [sessionId]: { id: sessionId, blank: true, title: undefined, retainedBy: {} },
          },
          ids: ['session-0', sessionId],
          phase: 'ready',
        }),
        subscribe: () => () => {},
      },
      async create() { stats.created.push(sessionId); return sessionId },
      retain(id, options) {
        stats.retained.push(id)
        stats.retainOptions.push({ id, options })
        return {
          sessionId: id,
          binding: { ctx: { get: (name) => (name === 'conversation' ? conversations : undefined) } },
          ready: Promise.resolve(),
          release() { stats.released.push(id) },
        }
      },
    },
    workspaces: {
      list: {
        getSnapshot: () => ({ items: [{ workspaceId: 'ws-1', sessionIds: [] }], archivedSessionIds: [] }),
        subscribe: () => () => {},
      },
    },
    locale: {
      register(namespace, locale, dict) {
        dictionaries[`${namespace}:${locale}`] = dict
        return () => {}
      },
      bind(namespace) {
        return (key, params) => {
          const template = (dictionaries[`${namespace}:zh`] ?? {})[key]
          if (template === undefined) return key
          return params === undefined ? template : template.replace(/\{(\w+)\}/g, (m, n) => (n in params ? String(params[n]) : m))
        }
      },
    },
    uiWorkspace: {
      async archiveSession(id, options) { stats.archived.push({ id, options }) },
    },
  }
  return ctx
}
let services = {}

/* ---------- 加载模块 ---------- */
let moduleExports
const windowStub = {
  __ModuleLoader__: {
    load(registration) {
      moduleExports = registration.factory((id) => {
        if (id === 'react') return ReactStub
        throw new Error(`unexpected require(${JSON.stringify(id)})`)
      })
    },
  },
}
try {
  new Function('window', 'require', 'document', 'localStorage', SRC)(
    windowStub, () => { throw new Error('top-level require') }, documentStub, localStorageStub,
  )
  pass('模块工厂可加载（factory 求值未抛错）')
} catch (error) {
  fail(`模块工厂加载失败：${error.message}`)
}

if (moduleExports !== undefined) {
  pass(`factory 返回模块，导出键：${Object.keys(moduleExports).join(', ')}`)
  lines.push(`     声明 inject：${(moduleExports.inject ?? []).join(', ')}`)

  const ctx = makeCtx()
  services = {
    slots: ctx.slots, resources: ctx.resources, sidebarRightTabs: ctx.sidebarRightTabs,
    sidebarRight: ctx.sidebarRight, sessions: ctx.sessions, workspaces: ctx.workspaces,
    locale: ctx.locale, uiWorkspace: ctx.uiWorkspace,
  }
  try {
    moduleExports.apply(ctx)
    pass('apply 执行完成，未抛错')
  } catch (error) {
    fail(`apply 抛错：${error.message}\n${error.stack?.split('\n').slice(0, 4).join('\n')}`)
  }

  const byKind = (kind) => registrations.filter((r) => r.kind === kind)
  pass(`effect 注册数：${effects.length}`)
  pass(`词典注册：${Object.keys(dictionaries).join(', ') || '（无）'}`)
  if (!Object.keys(dictionaries).includes('asideWindow:zh') || !Object.keys(dictionaries).includes('asideWindow:en')) {
    fail('中英词典没有同时注册')
  }
  pass(`resource 协议：${byKind('resource').map((r) => r.provider.protocol).join(', ') || '（无）'}`)
  pass(`tab 类型：${byKind('tabType').map((r) => `${r.definition.kind}/${r.definition.id}`).join(', ') || '（无）'}`)
  pass(`slot 注册：${byKind('slot').map((r) => `${r.spec.name}${r.spec.key ? `#${r.spec.key}` : ''}`).join(', ') || '（无）'}`)
  if (byKind('tabType').length === 0) fail('没有注册右栏 tab 类型')
  if (byKind('resource').length === 0) fail('没有注册资源协议')
  if (!byKind('slot').some((r) => r.spec.name === 'conversation.chat.selection-actions')) {
    fail('没有注册 conversation.chat.selection-actions（选区浮层里不会出现按钮）')
  }

  /* ---------- 渲染冒烟 ---------- */
  const sessionSnapshot = {
    blank: true, awaitingFirstTurn: false, running: false, promptAttempted: false, openState: 'open', removed: false, subagent: null,
  }
  const standardProps = {
    sessionId: 'session-1',
    useSession: (select) => select(sessionSnapshot),
    useConversation: (select) => select({ activeTargets: new Map() }),
    useSessions: (select) => select({ byId: { 'session-1': { blank: true } } }),
    useSessionStatus: () => new Map(),
    // 真实签名是 useResource(address) —— 协议只作类型参数，不是运行时参数。
    useResource: (address) => ({ status: 'live', value: { reference: { sessionId: 'session-1' } }, failure: undefined }),
    useTabInfo: () => ({
      tab: { contentId: 'dsh-resource://asidechat/session-1' },
      panel: { id: 'p1', isFloating: false },
      sidebar: { expanded: true, fullscreen: false },
    }),
    SessionProvider: 'SessionProvider',
    renderSlot: () => 'slot',
    renderFactorySlot: () => 'factory',
    readText: () => '选中的一段文字',
    clearSelection: () => {},
    dismiss: () => {},
    t: (key) => key,
  }
  for (const registration of byKind('slot')) {
    const Component = registration.component
    if (typeof Component !== 'function') { fail(`${registration.spec.name} 的组件不是函数`); continue }
    try {
      const rendered = Component({ ...standardProps })
      if (rendered === undefined || rendered === null) fail(`${registration.spec.name} 渲染返回空`)
      else pass(`渲染 ${registration.spec.name}${registration.spec.key ? `#${registration.spec.key}` : ''} 未抛错`)
    } catch (error) {
      fail(`渲染 ${registration.spec.name} 抛错：${error.message}`)
    }
  }

  /* ---------- 全链路：点按钮 -> 建会话 -> 开右栏 tab -> 写引用块 ---------- */
  const actionRegistration = byKind('slot').find((r) => r.spec.name === 'conversation.chat.selection-actions')
  if (actionRegistration === undefined) {
    fail('没有 conversation.chat.selection-actions 注册项（选区浮层里不会出现按钮）')
  } else {
    let dismissed = false
    try {
      // 注册的是包装组件：外层收槽位给的选区回调，内层是「在侧边询问」按钮。
      const wrapper = actionRegistration.component({
        sessionId: 'session-0',
        readText: () => '选中的一段文字',
        clearSelection: () => {},
        dismiss: () => { dismissed = true },
        t: (key) => key,
      })
      const button = wrapper.type(wrapper.props)
      if (button?.type !== 'button') throw new Error('动作不是按钮')
      button.props.onClick()
      await new Promise((resolve) => setTimeout(resolve, 10))
      if (stats.created.length === 1) pass(`点击按钮创建了 1 个新会话：${stats.created[0]}`)
      else fail(`点击按钮创建了 ${stats.created.length} 个会话（期望 1）`)
      const openedResource = stats.openedResources[0]
      if (openedResource?.address === 'dsh-resource://asidechat/session-1') {
        pass(`在右栏打开了对应 tab：${openedResource.address}（kind=${openedResource.options?.kind}）`)
      } else {
        fail(`右栏 tab 地址不对：${openedResource?.address}`)
      }
      if (dismissed) pass('点击后关闭了选区浮层')
      else fail('点击后没有关闭选区浮层')
      const retainOptions = stats.retainOptions.filter((entry) => entry.id === 'session-1')
      if (retainOptions.length > 0 && retainOptions.every((entry) => entry.options?.facets?.conversation === true)) {
        pass('取会话时声明了 conversation facet（否则旁问正文不会渲染消息）')
      } else {
        fail(`取会话时缺少 conversation facet：${JSON.stringify(retainOptions)}`)
      }
      const quoted = stats.quoteNodes[0]
      if (quoted === '选中的一段文字') pass(`选中的文字以引用节点写入旁问草稿（insertQuote）：${JSON.stringify(quoted)}`)
      else fail(`没有用 insertQuote 写入引用节点：${JSON.stringify(stats.quoteNodes)}`)
      const sourceDraft = stats.drafts.find((entry) => typeof entry?.prompt === 'string' && entry.prompt.includes('session-0'))
      if (sourceDraft !== undefined && sourceDraft.prompt.includes('主对话会话')) {
        pass('旁问来源说明写入草稿（含来源会话 id 与标题，供模型按需读取来源会话）')
      } else {
        fail(`没有把来源会话 id 写进旁问草稿：${JSON.stringify(stats.drafts)}`)
      }

      // 回归项：旁问会话的左栏行要被藏起来（本地名单 + 一条按 data-row-key 定址的样式）。
      const hiddenStyle = styleElements.find((element) => element['data-purpose'] === 'aside-window-hidden-rows')
      if (hiddenStyle === undefined) fail('没有注入隐藏左栏行的样式表')
      else if (hiddenStyle.textContent.includes('[data-row-key="session:session-1"]')) pass('旁问会话的左栏行被样式隐藏')
      else fail(`隐藏样式里没有旁问会话：${JSON.stringify(hiddenStyle.textContent)}`)
      const hiddenList = JSON.parse(localStorageStub.getItem('dsh.aside-window.hidden.v1') ?? '[]')
      if (hiddenList.includes('session-1')) pass('旁问会话写进了本地隐藏名单')
      else fail(`本地隐藏名单没有旁问会话：${JSON.stringify(hiddenList)}`)
    } catch (error) {
      fail(`点击流程抛错：${error.message}`)
    }
  }

  /* ---------- 资源协议：地址 -> 会话引用，关闭时释放并归档空会话 ---------- */
  const provider = byKind('resource')[0]?.provider
  if (provider !== undefined) {
    const controller = new AbortController()
    const iterator = provider.open('dsh-resource://asidechat/session-1', { signal: controller.signal })[Symbol.asyncIterator]()
    try {
      const first = await iterator.next()
      if (first.done === true) fail('资源流立即结束，没有产出会话引用')
      else pass(`资源流首帧：ok=${first.value.ok} sessionId=${first.value.value?.reference?.sessionId}`)
      if (stats.released.includes('session-1')) pass('tab 接住会话后归还了写草稿用的临时引用')
      else fail('tab 接住会话后没有归还临时引用（引用可能泄漏）')
      controller.abort()
      await iterator.next()
      pass('中止信号后资源流正常收尾')
      const archive = stats.archived.at(-1)
      if (archive?.id === 'session-1' && archive?.options?.stopActivity === true) {
        pass('关闭 tab 时归档了旁问会话（并停掉活动）')
      } else {
        fail(`关闭 tab 没有归档会话：${JSON.stringify(stats.archived)}`)
      }
      const hiddenAfterClose = JSON.parse(localStorageStub.getItem('dsh.aside-window.hidden.v1') ?? '[]')
      if (!hiddenAfterClose.includes('session-1')) pass('关闭 tab 后把旁问移出了隐藏名单（归档视图里可以找回）')
      else fail(`关闭 tab 后旁问仍在隐藏名单里：${JSON.stringify(hiddenAfterClose)}`)
      const styleAfterClose = styleElements.find((element) => element['data-purpose'] === 'aside-window-hidden-rows')
      if (styleAfterClose !== undefined && !styleAfterClose.textContent.includes('[data-row-key="session:session-1"]')) {
        pass('关闭 tab 后隐藏规则也已移除')
      } else {
        fail(`关闭 tab 后隐藏规则还在：${JSON.stringify(styleAfterClose?.textContent)}`)
      }
    } catch (error) {
      fail(`资源流抛出：${error.message}`)
    }
  }
}

console.log(lines.join('\n'))
console.log(failures.length === 0 ? '\n冒烟测试通过（含全链路）' : `\n${failures.length} 项未通过`)
process.exitCode = failures.length === 0 ? 0 : 1
