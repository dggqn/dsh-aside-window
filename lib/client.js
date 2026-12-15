/** 插件模块 id，与 package.json 的 name 一致。 */
const PLUGIN_ID = 'dsh-aside-window';
/** 右栏 tab 类型在注册表里的实现 id。 */
const TAB_ID = PLUGIN_ID;
/** 资源协议名；地址里的令牌就是旁问自己的会话 id。 */
const PROTOCOL = 'asidechat';
/** 地址前缀；'**' 模式只认这个字面前缀。 */
const ADDRESS_PREFIX = 'dsh-resource://asidechat/';
/** locale 命名空间。 */
const NS = 'asideWindow';
/** 选区浮层里本插件动作的 id（`conversation.chat.selection-actions` 的一项）。 */
const ACTION_ID = 'aside-window';
/** 右栏 tab 正文里承载会话的 slot 名（本插件私有的子 slot）。 */
const CHAT_SLOT = 'aside.window';
/** 草稿写入的重试节奏：约 2 秒内等编辑器就绪。 */
const SEED_ATTEMPTS = 240;
const SEED_INTERVAL_MS = 50;
/**
 * 左栏隐藏名单的本地键。
 *
 * 宿主没有“不列出的普通会话”：会话一有内容就会成为左栏的一行。
 * 旁问要的是临时对话，所以插件把创建过的旁问 id 记在本地，
 * 再用一条按 data-row-key 定址的样式遮掉对应行（见 hiddenRowRule）。
 */
const HIDDEN_KEY = 'dsh.aside-window.hidden.v1';
/** 名单上限：只保留最近的旁问，避免本地存储无限增长。 */
const HIDDEN_LIMIT = 200;
/** 运行时词典：与 locale/*.json 的内容一致，注册进宿主 locale 服务后按当前语言取词。 */
const DICTIONARIES = {
    zh: {
        'action.askAside': '在侧边询问',
        'action.askAsideAria': '选中这段内容，在右侧栏新开一个独立对话继续询问',
        'header.label': '旁问',
        'header.title': '在右侧栏开一个独立的旁问对话',
        'header.aria': '在右侧栏开一个独立的旁问对话',
        'tab.title': '旁问',
        'tab.opening': '正在建立旁问会话…',
        'tab.notFound': '这个旁问会话已不存在',
    },
    en: {
        'action.askAside': 'Ask aside',
        'action.askAsideAria': 'Open the selected text in a new conversation in the right Sidebar',
        'header.label': 'Aside',
        'header.title': 'Open an independent aside conversation in the right Sidebar',
        'header.aria': 'Open an independent aside conversation in the right Sidebar',
        'tab.title': 'Aside',
        'tab.opening': 'Starting the aside conversation…',
        'tab.notFound': 'This aside conversation no longer exists',
    },
};
/** 词典都没注册成功时的兜底文案，保证界面永远可读。 */
const FALLBACK = DICTIONARIES.zh;
window.__ModuleLoader__.load({
    id: PLUGIN_ID,
    factory(require) {
        const React = require('react');
        const h = React.createElement;
        /** 样式注入：同 id 只注入一次，带 data-plugin 供 HMR 回收。 */
        function ensureStyle(id, css) {
            if (typeof document === 'undefined')
                return;
            if (document.querySelector(`style[data-plugin="${id}"]`) !== null)
                return;
            const style = document.createElement('style');
            style.setAttribute('data-plugin', PLUGIN_ID);
            style.textContent = css;
            document.head.append(style);
        }
        /** 读取左栏隐藏名单；本地存储不可用或内容损坏时退回空名单。 */
        function loadHiddenSessions() {
            try {
                if (typeof localStorage === 'undefined')
                    return new Set();
                const parsed = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
                const ids = Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
                return new Set(ids);
            }
            catch (error) {
                console.warn('[aside-window] could not read the hidden session list:', error);
                return new Set();
            }
        }
        /** 写入左栏隐藏名单，只保留最近 {@link HIDDEN_LIMIT} 条。 */
        function persistHiddenSessions(hidden) {
            try {
                if (typeof localStorage === 'undefined')
                    return;
                localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden].slice(-HIDDEN_LIMIT)));
            }
            catch (error) {
                console.warn('[aside-window] could not persist the hidden session list:', error);
            }
        }
        /**
         * 一条隐藏左栏会话行的样式。
         * 会话行在宿主里带 `data-row-key="session:<id>"`，按它定址比改宿主数据可靠，
         * 也不会动到会话本身；id 里的引号与反斜杠先剔掉，避免破坏选择器。
         */
        function hiddenRowRule(sessionId) {
            return `[data-row-key="session:${sessionId.replace(/["\\]/g, '')}"]{display:none!important}`;
        }
        /* ---------------- 地址与文本工具 ---------------- */
        /** 解析右栏旁问地址中的会话 id；不是本协议或格式不对时返回 undefined。 */
        function parseSessionId(address) {
            if (typeof address !== 'string' || !address.startsWith(ADDRESS_PREFIX))
                return undefined;
            try {
                const sessionId = decodeURIComponent(new URL(address).pathname.replace(/^\/+/, ''));
                return sessionId === '' ? undefined : sessionId;
            }
            catch {
                return undefined;
            }
        }
        /** 构造右栏旁问地址：令牌就是会话 id，刷新与重开都指向同一个会话。 */
        function asideAddress(sessionId) {
            return `${ADDRESS_PREFIX}${encodeURIComponent(sessionId)}`;
        }
        /** 选中的文本按 Markdown 引用块编码：每行一个 '> ' 前缀，空行写成 '>'。 */
        function asQuote(selection) {
            return selection.split(/\r?\n/)
                .map(line => (line.trim() === '' ? '>' : `> ${line}`))
                .join('\n');
        }
        /* ---------------- 选区动作：与宿主引用按钮同款胶囊 ---------------- */
        const ACTION_CSS = `
.asideAskAction {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: var(--dsw-font-xs-13);
  white-space: nowrap;
  cursor: pointer;
}
.asideAskAction:focus-visible { background: var(--dsw-alias-button-floating-hover); }
@media (hover: hover) { .asideAskAction:hover { background: var(--dsw-alias-button-floating-hover); } }
.asideAskGlyph { display: block; width: 12px; height: 12px; flex: none; opacity: 0.85; }
.asideHeaderButton {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-xs-13);
  cursor: pointer;
}
.asideHeaderButton:focus-visible { background: var(--dsw-alias-interactive-bg-hover); }
@media (hover: hover) { .asideHeaderButton:hover { background: var(--dsw-alias-interactive-bg-hover); } }
.asideHeaderButton .asideAskGlyph { width: 15px; height: 15px; }
`;
        /** 图标：左侧消息行 + 右侧对话列，表达“把内容带进侧栏”。 */
        function AsideAskGlyph() {
            return h('svg', {
                className: 'asideAskGlyph',
                viewBox: '0 0 16 16',
                'aria-hidden': true,
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.4,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
            }, h('rect', { x: 1.75, y: 2.75, width: 12.5, height: 10.5, rx: 2.4 }), h('path', { d: 'M9.6 2.75v10.5' }), h('path', { d: 'M4 6.5h2.2M4 9.2h2.2' }));
        }
        /**
         * 选区浮层里的「在侧边询问」次要动作。
         *
         * 浮层由宿主的 `message-quotes` 拥有：它画「引用」，并在同一行里渲染
         * `conversation.chat.selection-actions` 的贡献。本插件注册进这个槽位，
         * 不再抢浮层本身——浮层是单所有者、谁先 open() 谁赢，抢输了按钮就整个不出现。
         */
        function AsideSelectionAction(props) {
            // 与宿主引用按钮一致：按下时保留当前选区。
            const keepSelection = (event) => { event.preventDefault(); };
            const askAside = () => {
                const text = props.readText();
                if (text === null) {
                    props.dismiss();
                    return;
                }
                props.clearSelection();
                props.dismiss();
                props.openAside(text);
            };
            return h('button', {
                type: 'button',
                className: 'asideAskAction',
                'aria-label': props.t('action.askAsideAria'),
                onPointerDown: keepSelection,
                onClick: askAside,
            }, h(AsideAskGlyph, null), props.t('action.askAside'));
        }
        /* ---------------- 会话页头按钮：第二个入口（不依赖选区） ---------------- */
        /**
         * 会话页头里的“旁问”按钮。选区浮层在某些版本/焦点状态下不一定出现，
         * 这里提供一个稳定入口：直接新建一个空的旁问会话。
         */
        function AskAsideHeaderButton(props) {
            return h('button', {
                type: 'button',
                className: 'asideHeaderButton',
                'aria-label': props.t('header.aria'),
                title: props.t('header.title'),
                onClick: () => { props.openAside(); },
            }, h(AsideAskGlyph, null), props.t('header.label'));
        }
        /* ---------------- 右栏会话容器 ---------------- */
        /** 把共享的 conversation.content 工厂固定为 Chat 视图，隐藏标题行与宽度控制。 */
        function AsideConversationView(props) {
            return h(React.Fragment, null, props.renderSlot('conversation.session', { view: 'chat' }));
        }
        /** 右栏内嵌会话：按会话状态推导阶段后渲染共享 conversation.content（embedded）。 */
        function AsideChatPanel(props) {
            const { sessionId, useSession, useConversation, useSessions, renderFactorySlot } = props;
            const session = useSession(value => value);
            const conversation = useConversation(value => value);
            const active = conversation.activeTargets.size > 0
                || (!session.blank && !session.awaitingFirstTurn)
                || session.running;
            const shellPhase = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank';
            const summaryBlank = useSessions(state => state.byId[sessionId]?.blank);
            const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true;
            const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true);
            const phase = settling ? 'settling' : hero ? 'hero' : 'active';
            return renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero }, {
                slots: { views: AsideConversationView },
            });
        }
        /* ---------------- 右栏 tab 外框 ---------------- */
        const TAB_CSS = `
.asideTabRoot {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
}
.asideTabNotice {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  margin: 8px 12px 0;
  border-radius: 8px;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-xs-13);
}
.asideTabNotice[data-tone="error"] { color: var(--dsw-alias-state-error-primary); }
.asideTabNoticeText { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.asideTabSpinner {
  flex: none;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid var(--dsw-alias-border-l3);
  border-top-color: var(--dsw-alias-label-secondary);
  animation: asideTabSpin 0.9s linear infinite;
}
@keyframes asideTabSpin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .asideTabSpinner { animation: none; } }
`;
        /** 一条提示行；错误时用错误色，`busy` 时带加载环。 */
        function notice(text, tone, busy) {
            return h('div', { className: 'asideTabNotice', 'data-tone': tone }, busy ? h('span', { className: 'asideTabSpinner', 'aria-hidden': true }) : null, h('span', { className: 'asideTabNoticeText' }, text));
        }
        /**
         * 右栏 tab 正文：渲染一次旁问会话。
         *
         * 会话身份就是地址里的会话 id，因此关闭重开、分栏拖动、刷新页面都指向同一个会话：
         * 不会重复建会话，也不会把引用块再写一遍——引用块只在打开旁问的那一下写进草稿。
         */
        function AsideTab(props) {
            const { useTabInfo, useResource, SessionProvider, renderSlot, t } = props;
            const { tab } = useTabInfo();
            const sessionId = parseSessionId(tab.contentId);
            const resource = useResource(tab.contentId);
            if (sessionId === undefined || resource.status === 'failed') {
                return h('div', { className: 'asideTabRoot' }, notice(t('tab.notFound'), 'error', false));
            }
            if (resource.value === undefined) {
                return h('div', { className: 'asideTabRoot' }, notice(t('tab.opening'), 'plain', true));
            }
            return h('div', { className: 'asideTabRoot' }, h(SessionProvider, { session: resource.value.reference }, renderSlot(CHAT_SLOT, {})));
        }
        /* ---------------- 插件主体 ---------------- */
        return {
            inject: [
                'slots', 'sessions', 'resources', 'locale',
                'uiWorkspace', 'workspaces', 'sidebarRight', 'sidebarRightTabs',
            ],
            apply(ctx) {
                ensureStyle('aside-window-action', ACTION_CSS);
                ensureStyle('aside-window-tab', TAB_CSS);
                // 一行启动痕迹：排查“按钮没出现”时，Console 里能立刻区分“没激活”和“激活了但没挂上”；
                // 版本号用于确认页面跑的是不是刚改过的那份客户端脚本。
                console.info('[aside-window] client plugin active v1.3.0');
                /**
                 * 旁问会话在左栏的隐藏名单与承载它的样式表。
                 *
                 * 旁问是临时对话：创建后把 id 记进名单并注入一条规则遮掉它的左栏行，
                 * 名单写进本地存储，刷新后恢复的 tab 仍然不会让那一行冒出来。
                 */
                const hiddenSessions = loadHiddenSessions();
                let hiddenStyle;
                ctx.effect(() => {
                    if (typeof document === 'undefined')
                        return;
                    hiddenStyle = document.createElement('style');
                    hiddenStyle.setAttribute('data-plugin', PLUGIN_ID);
                    hiddenStyle.setAttribute('data-purpose', 'aside-window-hidden-rows');
                    document.head.append(hiddenStyle);
                    renderHiddenRows();
                    return () => {
                        hiddenStyle?.remove();
                        hiddenStyle = undefined;
                    };
                }, 'aside-window: hidden sidebar rows');
                /** 把名单重写成一份样式表；没有样式表（非浏览器环境）时什么也不做。 */
                function renderHiddenRows() {
                    if (hiddenStyle === undefined)
                        return;
                    hiddenStyle.textContent = [...hiddenSessions].map(hiddenRowRule).join('\n');
                }
                /** 把一次旁问会话记进隐藏名单：先落盘再重绘样式，刷新后同样生效。 */
                function hideAsideSession(sessionId) {
                    if (hiddenSessions.has(sessionId))
                        return;
                    hiddenSessions.add(sessionId);
                    while (hiddenSessions.size > HIDDEN_LIMIT) {
                        const oldest = hiddenSessions.values().next().value;
                        if (oldest === undefined)
                            break;
                        hiddenSessions.delete(oldest);
                    }
                    persistHiddenSessions(hiddenSessions);
                    renderHiddenRows();
                }
                /** 把一次已关闭的旁问移出隐藏名单：它已归档，回到普通的「已归档」会话里，可在归档视图找回。 */
                function unhideAsideSession(sessionId) {
                    if (!hiddenSessions.delete(sessionId))
                        return;
                    persistHiddenSessions(hiddenSessions);
                    renderHiddenRows();
                }
                /**
                 * 归档集合变化时对账：把已归档的 id 从隐藏名单里剔掉。
                 *
                 * 旧版本会把关闭后的旁问永久记在名单里，导致「全部对话（显示已归档）」里也看不到，
                 * 永远找不回；对账后它们变回普通的已归档会话，可以在左栏视图选项里查看并取消归档。
                 * 仍开着的旁问在打开时已解除归档，因此不会被误剔。
                 */
                function reconcileHiddenWithArchived() {
                    const archived = ctx.workspaces?.list?.getSnapshot?.()?.archivedSessionIds;
                    if (!Array.isArray(archived) || archived.length === 0)
                        return;
                    let changed = false;
                    for (const id of [...hiddenSessions]) {
                        if (!archived.includes(id))
                            continue;
                        hiddenSessions.delete(id);
                        changed = true;
                    }
                    if (!changed)
                        return;
                    persistHiddenSessions(hiddenSessions);
                    renderHiddenRows();
                }
                reconcileHiddenWithArchived();
                ctx.effect(() => {
                    const source = ctx.workspaces?.list;
                    if (typeof source?.subscribe !== 'function')
                        return;
                    return source.subscribe(() => { reconcileHiddenWithArchived(); });
                }, 'aside-window: reconcile hidden list with archived sessions');
                /**
                 * 页面是否正在卸载。刷新或关窗时资源流同样会中止，但那不是“用户关掉了旁问”，
                 * 这时不该归档会话，否则刷新后恢复的 tab 会指向一个已归档、发不出请求的会话。
                 */
                let pageUnloading = false;
                const markPageUnloading = () => { pageUnloading = true; };
                if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
                    window.addEventListener('pagehide', markPageUnloading);
                    ctx.effect(() => () => {
                        window.removeEventListener('pagehide', markPageUnloading);
                    }, 'aside-window: pagehide listener');
                }
                // 注册双语词典；未注册成功时 t() 会退回 FALLBACK。
                ctx.effect(() => {
                    const disposers = Object.entries(DICTIONARIES).map(([locale, dict]) => ctx.locale.register(NS, locale, dict));
                    return () => { for (const dispose of disposers)
                        dispose(); };
                }, 'aside-window: dictionaries');
                /** 当前语言下的文案；词典未就绪时回落到内置文案。 */
                const t = (key, params) => {
                    let text;
                    try {
                        const value = ctx.locale.bind(NS)(key, params);
                        if (value !== key)
                            text = value;
                    }
                    catch {
                        text = undefined;
                    }
                    if (text === undefined) {
                        const template = FALLBACK[key] ?? key;
                        text = params === undefined
                            ? template
                            : template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
                    }
                    return text;
                };
                /** 归档一次旁问：宿主侧标记归档，左栏（含归档筛选）也就不会再有它。 */
                function archiveAside(sessionId) {
                    try {
                        // 关掉标签页等于结束这次临时对话；还在跑的回合一并停掉，避免后台空转。
                        const pending = ctx.uiWorkspace.archiveSession(sessionId, { stopActivity: true });
                        void Promise.resolve(pending).catch((error) => {
                            console.warn('[aside-window] could not archive the aside session:', error);
                        });
                    }
                    catch (error) {
                        console.warn('[aside-window] could not archive the aside session:', error);
                    }
                }
                /**
                 * tab 打开时一律解除归档：刷新恢复的 tab、或插件重载时被“关闭即归档”误伤但仍开着的 tab，
                 * 都需要它才能继续对话。宿主侧的 unarchiveSession 对未归档会话是空操作，所以不必先查状态
                 * （查客户端快照还有竞态：归档刚发出时快照里还没有这个 id）。
                 */
                function restoreAsideSession(sessionId) {
                    if (typeof ctx.workspaces?.unarchiveSession !== 'function')
                        return;
                    void ctx.workspaces.unarchiveSession(sessionId).catch((error) => {
                        console.warn('[aside-window] could not restore the aside session:', error);
                    });
                }
                /**
                 * 写草稿用的临时引用。tab 的资源流接住会话后由它归还；
                 * 万一 tab 没打开，30 秒后兜底归还，避免引用泄漏。
                 */
                const tempRefs = new Map();
                const releaseTemp = (sessionId) => {
                    const reference = tempRefs.get(sessionId);
                    if (reference === undefined)
                        return;
                    tempRefs.delete(sessionId);
                    try {
                        reference.release();
                    }
                    catch (error) {
                        console.warn('[aside-window] temp release failed:', error);
                    }
                };
                ctx.effect(() => () => {
                    for (const sessionId of [...tempRefs.keys()])
                        releaseTemp(sessionId);
                }, 'aside-window: temp references');
                /** 当前会话所在的工作区，没有则取第一个工作区。 */
                const currentWorkspaceId = () => {
                    const list = ctx.workspaces?.list?.getSnapshot?.();
                    if (list === undefined || !Array.isArray(list.items) || list.items.length === 0)
                        return undefined;
                    const current = Object.values(ctx.sessions.list.getSnapshot().byId)
                        .find(row => (row?.retainedBy?.mainView ?? 0) > 0);
                    if (current !== undefined) {
                        const owner = list.items.find(item => item.sessionIds?.includes(current.id));
                        if (owner !== undefined)
                            return owner.workspaceId;
                    }
                    return list.items[0].workspaceId;
                };
                // 资源协议：地址 -> 会话引用。tab 关闭时释放引用，并把这次临时会话归档。
                ctx.effect(() => ctx.resources.register({
                    protocol: PROTOCOL,
                    async *open(address, openContext) {
                        const sessionId = parseSessionId(address);
                        if (sessionId === undefined)
                            throw new Error(`aside window: invalid address "${address}"`);
                        const { signal } = openContext;
                        if (signal.aborted)
                            return;
                        // 刷新恢复的 tab 可能指向已归档的会话；重新打开时补记隐藏规则（旧版本创建的会话没有记录）。
                        restoreAsideSession(sessionId);
                        hideAsideSession(sessionId);
                        // 必须声明 conversation facet：它才会为这个会话计算会话数据（聊天节点、分组视图）；
                        // 少了它，输入框照样能发消息，但旁问窗口里永远看不到消息和回复。
                        const reference = ctx.sessions.retain(sessionId, {
                            source: TAB_ID,
                            facets: { conversation: true },
                        });
                        // tab 自己已经拿住会话了，写草稿时的那份临时引用可以在这里归还。
                        releaseTemp(sessionId);
                        try {
                            yield { ok: true, value: { reference } };
                            await new Promise((resolve) => {
                                if (signal.aborted) {
                                    resolve();
                                    return;
                                }
                                signal.addEventListener('abort', () => { resolve(); }, { once: true });
                            });
                        }
                        finally {
                            try {
                                reference.release();
                            }
                            catch (error) {
                                console.warn('[aside-window] release failed:', error);
                            }
                            // 关掉旁问就是结束这次临时对话：宿主侧归档（跑着的回合一起停掉），
                            // 同时移出隐藏名单——默认视图看不到它，但归档视图里仍能找到并取消归档。
                            // 页面正在卸载时不归档也不解除隐藏，留给刷新后恢复的 tab。
                            if (!pageUnloading) {
                                unhideAsideSession(sessionId);
                                archiveAside(sessionId);
                            }
                        }
                    },
                }), 'aside-window: aside resource');
                // tab 类型：右栏里的“旁问”页。标题按会话当前标题显示，开多个旁问时也能区分。
                ctx.effect(() => ctx.sidebarRightTabs.register({
                    id: TAB_ID,
                    kind: 'asidechat',
                    patterns: [`${ADDRESS_PREFIX}**`],
                    priority: 'extension',
                    canOpen: address => parseSessionId(address) !== undefined,
                    title: (address) => {
                        const sessionId = parseSessionId(address);
                        const label = sessionId === undefined
                            ? undefined
                            : ctx.sessions.list.getSnapshot().byId[sessionId]?.title?.trim();
                        return label === undefined || label === '' ? t('tab.title') : label;
                    },
                }), 'aside-window: tab type');
                /**
                 * 拼出写进旁问草稿的「旁问来源」说明。
                 *
                 * 让旁问里的模型知道它是从哪个会话开的（只给会话 id 和标题，不继承主对话上下文）；
                 * 需要了解来源会话时，模型可以按这个 id 去读会话日志。
                 */
                const buildSourceLine = (sourceSessionId, sourceTitle) => {
                    if (sourceSessionId === undefined)
                        return undefined;
                    const title = sourceTitle?.trim();
                    const label = title !== undefined && title !== '' ? `「${title}」` : '';
                    return `[旁问来源] 来源会话${label} id: ${sourceSessionId}。本旁问未继承该会话的上下文；需要了解该会话内容时，可在 DSH 的 sessions 目录（默认 ~/.dsh/sessions）下按该 id 找到并读取会话日志（session.v4.jsonl.zstd）。`;
                };
                /**
                 * 把旁问来源说明和选中文本写进旁问会话的草稿。
                 *
                 * 来源说明是普通文本；选中文本走宿主的 `insertQuote`，和主对话里点「引用文本」得到的是
                 * 同一种原子引用节点（composer 里渲染成同一个引用样式）。编辑器或会话还没就绪时短暂重试。
                 */
                const seedAsideDraft = (reference, sourceLine, text) => {
                    const needsText = typeof text === 'string' && text.trim() !== '';
                    let sourceDone = sourceLine === undefined || sourceLine === '';
                    let quoteInserted = false;
                    if (sourceDone && !needsText)
                        return;
                    let attempts = 0;
                    const schedule = () => {
                        if (attempts >= SEED_ATTEMPTS)
                            return;
                        setTimeout(attempt, SEED_INTERVAL_MS);
                    };
                    const attempt = () => {
                        if (sourceDone && (!needsText || quoteInserted))
                            return;
                        attempts += 1;
                        try {
                            const scoped = reference.binding.ctx.get('conversation');
                            if (scoped === undefined) {
                                schedule();
                                return;
                            }
                            if (!sourceDone && sourceLine !== undefined) {
                                const result = scoped.input.requestDraftInitialization(reference.binding, {
                                    prompt: sourceLine,
                                    whenDraftExists: 'append',
                                });
                                if (result === 'blocked') {
                                    schedule();
                                    return;
                                }
                                sourceDone = true;
                            }
                            if (needsText && text !== undefined && !quoteInserted) {
                                const input = scoped.input.for(reference.binding.ctx);
                                if (typeof input.insertQuote === 'function') {
                                    if (!input.insertQuote(text)) {
                                        schedule();
                                        return;
                                    }
                                    quoteInserted = true;
                                }
                                else {
                                    // 兜底：宿主没有 insertQuote 时退回 Markdown 引用文本。
                                    const result = scoped.input.requestDraftInitialization(reference.binding, {
                                        prompt: asQuote(text),
                                        whenDraftExists: 'append',
                                    });
                                    if (result === 'blocked') {
                                        schedule();
                                        return;
                                    }
                                    quoteInserted = true;
                                }
                            }
                        }
                        catch (error) {
                            console.warn('[aside-window] could not seed the aside draft:', error);
                        }
                    };
                    attempt();
                };
                /**
                 * 打开一次旁问：新建独立会话 -> 记进左栏隐藏名单 -> 在右栏打开 tab -> 把选区写进该会话草稿。
                 * 创建失败只记录原因；tab 打不开时立即归档新会话，不留孤儿会话。
                 */
                const openAside = async (text, sourceSessionId) => {
                    const workspaceId = currentWorkspaceId();
                    const sourceId = sourceSessionId ?? Object.values(ctx.sessions.list.getSnapshot().byId)
                        .find(row => (row?.retainedBy?.mainView ?? 0) > 0)?.id;
                    const sourceTitle = sourceId === undefined
                        ? undefined
                        : ctx.sessions.list.getSnapshot().byId[sourceId]?.title;
                    const sourceLine = buildSourceLine(sourceId, sourceTitle);
                    let sessionId;
                    try {
                        sessionId = await ctx.sessions.create(workspaceId === undefined ? {} : { workspaceId });
                    }
                    catch (error) {
                        console.error('[aside-window] could not create the aside session:', error);
                        return;
                    }
                    // 会话一建出来就遮掉它的左栏行：等它有了第一条消息，那一行本来就会冒出来。
                    hideAsideSession(sessionId);
                    try {
                        ctx.sidebarRight.openResource(asideAddress(sessionId), { kind: 'asidechat', preferNewPane: true });
                    }
                    catch (error) {
                        console.error('[aside-window] could not open the aside tab:', error);
                        unhideAsideSession(sessionId);
                        archiveAside(sessionId);
                        return;
                    }
                    // 写草稿要等会话可渲染；这份临时引用由 tab 的资源流接住后归还，
                    // 若 tab 迟迟没打开则 30 秒后兜底归还（见 tempRefs）。
                    const reference = ctx.sessions.retain(sessionId, {
                        source: TAB_ID,
                        facets: { conversation: true },
                    });
                    tempRefs.set(sessionId, reference);
                    setTimeout(() => { releaseTemp(sessionId); }, 30000);
                    try {
                        await reference.ready;
                    }
                    catch (error) {
                        console.warn('[aside-window] the aside session did not open:', error);
                    }
                    seedAsideDraft(reference, sourceLine, text);
                };
                const hooks = { t };
                // 选区入口：挂在宿主「引用」浮层的次要动作位，不参与浮层所有者的竞争。
                ctx.slots.inject('conversation.chat.selection-actions', () => ctx.slots.register({
                    name: 'conversation.chat.selection-actions',
                    id: ACTION_ID,
                    order: 10,
                }, (props) => h(AsideSelectionAction, {
                    t,
                    readText: props.readText,
                    clearSelection: props.clearSelection,
                    dismiss: props.dismiss,
                    openAside: (text) => { void openAside(text, props.sessionId); },
                })));
                // 页头入口：不依赖选区浮层，选不到文字时也能开旁问。
                ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
                    name: 'conversation.session.header.actions',
                    id: 'aside-window-header',
                    order: 15,
                }, (props) => h(AskAsideHeaderButton, {
                    t,
                    openAside: () => { void openAside(undefined, props.sessionId); },
                })));
                // tab 正文：外框 + 内嵌会话容器。
                ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
                    name: 'sidebar.right.pane.tab',
                    key: TAB_ID,
                    children: { [CHAT_SLOT]: { kind: 'single', scope: 'session' } },
                    inject: () => hooks,
                }, AsideTab));
                ctx.slots.inject(CHAT_SLOT, () => ctx.slots.register({
                    name: CHAT_SLOT,
                }, AsideChatPanel));
            },
        };
    },
});
