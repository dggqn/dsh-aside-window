/**
 * 本插件依赖的 DSH 客户端契约的最小类型子集。
 *
 * 插件是动态加载的客户端包：运行时只拿到宿主通过 factory `require` 给的 react 种子，
 * 也不应把 @deepseek-ai/* 的类型包（版本随宿主变化）绑进来。
 * 所以这里只声明插件真正调用到的成员，并在注释里标注对应的宿主契约，方便宿主升级时对照。
 */
import type { ReactNode } from 'react'

export type SessionId = string
export type WorkspaceId = string

/** 可观察快照源（@deepseek-ai/dsh-client-store 的 ObservableSnapshot）。 */
export interface ObservableSnapshot<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

/** 会话列表中的一条摘要（SessionSummary 的子集）。 */
export interface SessionSummary {
  readonly id: SessionId
  readonly title?: string
  readonly blank?: boolean
  readonly retainedBy?: { readonly mainView?: number }
}

/** 会话列表快照（SessionListState 的子集）。 */
export interface SessionListState {
  readonly byId: Readonly<Record<string, SessionSummary | undefined>>
  readonly ids: readonly SessionId[]
}

/** 会话对象快照（SessionSnapshot 的子集）。 */
export interface SessionSnapshot {
  readonly blank: boolean
  readonly awaitingFirstTurn: boolean
  readonly running: boolean
  readonly promptAttempted: boolean
  readonly openState: 'cold' | 'loading' | 'open' | 'error'
}

/** 会话对话状态（uiConversation 快照的子集）。 */
export interface ConversationSnapshot {
  readonly activeTargets: ReadonlySet<unknown>
}

/** 会话被 retain 时挂载的 binding（SessionBinding 的子集）。 */
export interface SessionBinding {
  readonly ctx: { get(name: string): unknown }
}

/** 会话引用：持有期间会话可被渲染、事件连接保持打开（SessionReference 的子集）。 */
export interface SessionReference {
  readonly sessionId: SessionId
  readonly binding: SessionBinding
  readonly ready: Promise<unknown>
  release(): void
}

/** 会话输入门面（SessionInput 的子集）：本插件只用它插入原子引用块。 */
export interface SessionInput {
  /**
   * 插入一个原子引用：composer 里渲染成与主对话「引用文本」同款的引用块，
   * 发送时消息体里是 Markdown blockquote。
   * @returns 是否被编辑器接受（会话或编辑器未就绪时为 false）。
   */
  insertQuote(text: string): boolean
}

/** conversation.input 面（SessionInputResolver 的子集）。 */
export interface ConversationInputResolver {
  /** 取某个会话作用域上下文的输入门面；会话必须已被 retain。 */
  for(actx: SessionBinding['ctx']): SessionInput
  requestDraftInitialization(
    binding: SessionBinding,
    options: { prompt: string; whenDraftExists?: 'replace' | 'append' | 'keep' },
  ): string
}

/** 会话作用域里的 conversation 服务（ConversationService 的子集）。 */
export interface ConversationScope {
  readonly input: ConversationInputResolver
}

/** 取会话时的选项（SessionRetainOptions 的子集）。 */
export interface SessionRetainOptions {
  /** 引用来源标识（SessionReferenceSource）。 */
  readonly source: string
  /** 需要宿主为该会话计算的 facet；conversation 决定聊天节点/分组是否可用。 */
  readonly facets?: Readonly<{ conversation?: true }>
  /** 是否保持事件连接（默认 true）。 */
  readonly connection?: boolean
}

/** ctx.sessions（ISessions 的子集）。 */
export interface SessionsService {
  readonly list: ObservableSnapshot<SessionListState>
  create(options?: {
    workspaceId?: WorkspaceId
    cwd?: string
    sessionId?: SessionId
    agentPreset?: string
  }): Promise<SessionId>
  retain(target: SessionId, options: SessionRetainOptions): SessionReference
}

/** 工作区视图（WorkspaceView 的子集）。 */
export interface WorkspaceView {
  readonly workspaceId: WorkspaceId
  readonly sessionIds?: readonly SessionId[]
}

/** 工作区列表快照（WorkspaceSnapshot 的子集）。 */
export interface WorkspaceListState {
  readonly items: readonly WorkspaceView[]
  readonly archivedSessionIds?: readonly SessionId[]
}

/** ctx.workspaces（IWorkspaces 的子集）。 */
export interface WorkspacesService {
  readonly list: ObservableSnapshot<WorkspaceListState>
  archiveSession(sessionId: SessionId, options?: { readonly stopActivity?: boolean }): Promise<void>
  unarchiveSession(sessionId: SessionId): Promise<void>
}

/** ctx.uiWorkspace（IWorkspaceUi 的子集）：导航与归档入口。 */
export interface UiWorkspaceService {
  archiveSession(sessionId: SessionId, options?: { readonly stopActivity?: boolean }): Promise<void> | void
}

/** 资源流的打开上下文：本插件只用其中止信号。 */
export interface ResourceOpenContext {
  readonly signal: AbortSignal
}

/** 资源流产出的一帧。 */
export type ResourceChunk = { readonly ok: true; readonly value: { readonly reference: SessionReference } }

/** ctx.resources.register 的 provider（旁问私有协议 asidechat）。 */
export interface ResourceProvider {
  readonly protocol: string
  open(address: string, openContext: ResourceOpenContext): AsyncGenerator<ResourceChunk, void, void>
}

/** ctx.resources（Resources 服务的子集）。 */
export interface ResourcesService {
  register(provider: ResourceProvider): () => void
}

/** ctx.locale（Locale 服务的子集）。 */
export interface LocaleService {
  register(namespace: string, locale: string, dict: Record<string, string>): () => void
  bind(namespace: string): (key: string, params?: Record<string, unknown>) => string
}

/** 右栏标签页定义（SidebarRightTabDefinition 的子集）。 */
export interface SidebarRightTabDefinition {
  readonly id: string
  readonly kind: string
  readonly patterns: readonly string[]
  readonly priority: string
  canOpen(address: string): boolean
  title(address: string): string | undefined
}

/** ctx.sidebarRightTabs（标签页类型注册表）。 */
export interface SidebarRightTabsService {
  register(definition: SidebarRightTabDefinition): () => void
}

/** ctx.sidebarRight（打开右栏内容）。 */
export interface SidebarRightService {
  openResource(address: string, options?: { readonly kind?: string; readonly preferNewPane?: boolean }): void
}

/** 槽位注册描述（slots.register 的 spec 子集）。 */
export interface SlotRegistration {
  readonly name: string
  readonly id?: string
  readonly key?: string
  readonly order?: number
  readonly children?: Readonly<Record<string, { readonly kind: 'single' | 'list'; readonly scope?: string }>>
  readonly inject?: () => unknown
}

/** ctx.slots（slot 服务的子集）：注册槽位贡献。 */
export interface SlotsService {
  inject(key: string, callback: () => () => void): () => void
  register<P>(spec: SlotRegistration, component: (props: P) => ReactNode): () => void
}

/** 槽位 `conversation.chat.selection-actions` 的 owner props。 */
export interface SelectionActionOwnerProps {
  readText(): string | null
  clearSelection(): void
  dismiss(): void
}

/** 这一版客户端插件拿到的 Cordis 上下文（只列本插件用到的服务）。 */
export interface AsideClientContext {
  effect(setup: () => void | (() => void), label?: string): () => void
  sessions: SessionsService
  workspaces: WorkspacesService
  uiWorkspace: UiWorkspaceService
  slots: SlotsService
  resources: ResourcesService
  locale: LocaleService
  sidebarRight: SidebarRightService
  sidebarRightTabs: SidebarRightTabsService
}
