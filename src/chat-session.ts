// Keep the session alive across panel unmounts.

import { chatPath, buildAgentRequestBody } from './chat-request'
import { proposalKind } from './proposal-kind'
export { chatPath, buildAgentRequestBody, proposalKind }
export type { AgentPlanPayload, AgentRequestMetadata, AgentRequestBody } from './chat-request'
import { computed, effectScope, onScopeDispose, ref, watch } from 'vue'
import { CLIENT_SIDE_TOOLS } from './proposal-tools'
import { Chat } from '@ai-sdk/vue'
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithToolCalls,
  type UIMessage,
} from 'ai'
import { getShellContext, type ShellContext, type RouteContext } from './shell-bridge'
import type { MessageBus } from './main'
import type { AskState, Plan, ProposalState } from './types'
import {
  activePlan,
  applyGatedPlan,
  applyPlanToolCall,
  gateProposal,
  isPlanTool,
  markStepProgress,
  planHistory,
  resetPlans,
  restorePlans,
  snapshotPlans,
} from './plan-state'
import type { GatedPlanPayload } from './plan-state'
import { attachmentOf, isAttachmentPart, stripAttachmentsForStorage } from './attachments'
import {
  deleteAttachments,
  pruneOldAttachments,
  restoreAttachments,
  saveAttachments,
} from './attachment-store'
import {
  callBrowserTool,
  currentStudy,
  studyPrefix,
  type StudySession,
  listBrowserTools,
  type BrowserToolDescriptor,
} from './browser-tool-registry'

let _hostBus: MessageBus | null = null
let hostApplyProposal: ((p: unknown) => void) | null = null
export function setHostBridge(opts: { bus: MessageBus; applyProposal: (p: unknown) => void }) {
  _hostBus = opts.bus
  hostApplyProposal = opts.applyProposal
}

// Keep the turn's editor separate from the panel's most recent mount.
// Reopening the panel on another cohort must never retarget pending edits.
let turnEditor: string | null | undefined

function editorIdentity(ctx: ShellContext) {
  const route = ctx.routeContext
  return JSON.stringify([ctx.sourceKey, route?.routeName, route?.routeParams, ctx.route,
    route?.artifact?.kind, route?.artifact?.id, ctx.cohort?.id, ctx.conceptSet?.id])
}

function editorSnapshot(ctx: ShellContext): string | null {
  if (!ctx.routeContext && !ctx.route && !ctx.cohort && !ctx.conceptSet) return null
  // Include revision fields supplied by newer hosts and summaries from older ones.
  return JSON.stringify([ctx.sourceKey, ctx.routeContext, ctx.route, ctx.cohort, ctx.conceptSet])
}

export function captureProposalContext(ctx: ShellContext) {
  turnEditor = editorSnapshot(ctx)
}

export interface LastNavigation {
  id: string             // tool call id, used to dedupe display
  toName: string         // route the agent navigated to
  reason?: string
  previous: { name: string; params: Record<string, string | number> } | null
  at: number             // Date.now() — used by ChatPanel to expire after 5s
}

export const lastNavigation = ref<LastNavigation | null>(null)

export interface NavigateHandlerDeps {
  addToolResult: (r: { tool: string; toolCallId: string; output: unknown }) => void
}

// Only dispatch browser tools advertised for this request. The live registry handles
// tools removed since then.
let advertisedBrowserTools = new Set<string>()
// A future host command must opt in explicitly. A similarly named direct
// apply, save or execution tool must never silently join study conversations.
const studyTools = new Set([
  'get_study', 'get_editor_context', 'get_validation',
  'list_study_types', 'list_modules', 'get_module_schema',
  'navigate', 'search_cohorts', 'get_study_summary', 'get_export_preview',
  'validate_proposal', 'propose_changes',
])

export function snapshotBrowserTools(): BrowserToolDescriptor[] {
  const descriptors = listBrowserTools()
  const prefix = studyPrefix(descriptors)
  const tools = studyScope
    ? descriptors.filter(({ name }) => prefix && name.startsWith(prefix + '_') && studyTools.has(name.slice(prefix.length + 1)))
    : descriptors
  advertisedBrowserTools = new Set(tools.map(t => t.name))
  return tools
}

// Returns false (and does nothing) for a tool that was not advertised as a
// browser tool, leaving server-tool calls to the stream's own result.
export function dispatchBrowserToolCall(
  toolCall: { toolCallId: string; toolName: string; input: unknown },
  deps: NavigateHandlerDeps,
): boolean {
  if (!advertisedBrowserTools.has(toolCall.toolName)) return false
  if (studyScope && (currentStudy() !== studyScope || !listBrowserTools().some(t => t.name === toolCall.toolName))) {
    deps.addToolResult({ tool: toolCall.toolName, toolCallId: toolCall.toolCallId,
      output: { success: false, error: 'Study tools changed. Read the active study again.' } })
    return true
  }
  void callBrowserTool(toolCall.toolName, toolCall.input)
    .then(output => deps.addToolResult({
      tool: toolCall.toolName,
      toolCallId: toolCall.toolCallId,
      output,
    }))
    .catch(error => deps.addToolResult({
      tool: toolCall.toolName,
      toolCallId: toolCall.toolCallId,
      output: {
        success: false,
        error: studyScope ? 'Study tool unavailable. Refresh the study context.' : error instanceof Error ? error.message : String(error),
      },
    }))
  return true
}

interface CapabilityApplyResult {
  applied: boolean
  kind?: string
  id?: number | string
  name?: string
  error?: string
}

export async function handleNavigateTool(
  toolCall: { toolCallId: string; input: unknown },
  deps: NavigateHandlerDeps
): Promise<void> {
  const args = (toolCall.input ?? {}) as Record<string, unknown>

  // Capture the previous route before navigating so the user can undo.
  const ctx = sessionRouteContext.value
  const previous = ctx?.routeName
    ? { name: ctx.routeName, params: { ...(ctx.routeParams ?? {}) } as Record<string, string | number> }
    : null

  let res: CapabilityApplyResult | undefined
  try {
    res = await _hostBus?.request<CapabilityApplyResult>('capability.apply', {
      name: 'navigate_to',
      args,
    })
  } catch {
    // Resolve timeouts and handler errors as failed applications so the agent receives a
    // tool result.
    res = undefined
  }

  if (!res?.applied) {
    deps.addToolResult({
      tool: 'navigate_to',
      toolCallId: toolCall.toolCallId,
      output: {
        success: false,
        applied: false,
        error: 'Unknown or hidden view',
        instruction:
          'navigate_to was rejected because the view is not in the route manifest. List your available views or pick a different one.',
      },
    })
    return
  }

  if (_hostBus && turnEditor !== undefined) {
    captureProposalContext(await getShellContext(_hostBus))
  }
  const toName = args.view as string
  const reason = typeof args.reason === 'string' ? args.reason : undefined

  lastNavigation.value = {
    id: toolCall.toolCallId,
    toName,
    reason,
    previous,
    at: Date.now(),
  }

  deps.addToolResult({
    tool: 'navigate_to',
    toolCallId: toolCall.toolCallId,
    output: {
      success: true,
      applied: true,
      route: toName,
      undoAvailable: previous !== null,
      instruction:
        'You took the user to a new view. Continue your turn; the user can undo via the toast if they wanted to stay.',
    },
  })
}

export function undoLastNavigation(): boolean {
  const ln = lastNavigation.value
  if (!ln || !ln.previous || !hostApplyProposal) return false
  hostApplyProposal({
    kind: 'navigate',
    route: { name: ln.previous.name, params: ln.previous.params },
    reason: 'Undo Pythia navigation',
  })
  lastNavigation.value = null
  return true
}

export function dismissLastNavigation(): void {
  lastNavigation.value = null
}

let endpoint = chatPath()
let studyScope: StudySession | null = null
const histories = new Map<StudySession, Map<string, string>>()
let memory: Map<string, string> | undefined

const INDEX_KEY = 'cohort-agent-plugin.sessions.v1.index'
const ACTIVE_KEY = 'cohort-agent-plugin.sessions.v1.active'
const SESSION_KEY = (id: string) => `cohort-agent-plugin.session.v1.${id}`

export { CLIENT_SIDE_TOOLS }

export const sessionToken = ref<string | null>(null)
export const sessionSourceKey = ref<string | null>(null)
// Updated by ChatPanel.send() with a fresh ShellContext snapshot before
// each chat request, so the model sees where the user is at submit time
// rather than at panel-mount time.
export const sessionRouteContext = ref<RouteContext | null>(null)
export const proposals = ref<Record<string, ProposalState>>({})
export const applyingProposal = computed(() =>
  Object.values(proposals.value).some(p => p.status === 'applying')
)
// Active ask_user prompts. Keyed by toolCallId so a refresh mid-question
// can re-render the buttons without losing state.
export const asks = ref<Record<string, AskState>>({})

export const maxStepsReached = ref(false)

// Read a fresh token from the host for each request.
let tokenProvider: (() => Promise<string>) | null = null
export function setTokenProvider(fn: (() => Promise<string>) | null) {
  tokenProvider = fn
}

export interface SessionMeta {
  id: string
  title: string
  updatedAt: number
}

export const sessionIndex = ref<SessionMeta[]>([])
export const activeSessionId = ref<string>('')

interface PersistedSession {
  messages: UIMessage[]
  proposals: Record<string, ProposalState>
  activePlan?: Plan | null
  planHistory?: Plan[]
  // Read-only aliases for sessions saved before the Checklist rename.
  activeChecklist?: Plan | null
  checklistHistory?: Plan[]
  asks?: Record<string, AskState>
}

let atlasAccount: string | null | undefined
function scoped(key: string) {
  return atlasAccount ? `atlas.${encodeURIComponent(atlasAccount)}.${key}` : key
}

function safeRead<T>(key: string, fallback: T): T {
  if (typeof localStorage === 'undefined') return fallback
  try {
    const raw = memory ? memory.get(key) : localStorage.getItem(scoped(key))
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function safeWrite(key: string, value: unknown) {
  if (typeof localStorage === 'undefined') return
  try {
    if (memory) memory.set(key, JSON.stringify(value))
    else localStorage.setItem(scoped(key), JSON.stringify(value))
  } catch {
    // quota exceeded or storage disabled — silently ignore
  }
}

// Auto-approval is a user preference shared across chats.
const AUTO_APPROVE_KEY = 'cohort-agent-plugin.autoApprove.v1'
export const autoApproveProposals = ref<boolean>(safeRead<boolean>(AUTO_APPROVE_KEY, false))

export function setAutoApproveProposals(value: boolean): void {
  autoApproveProposals.value = value
  safeWrite(AUTO_APPROVE_KEY, value)
}

function readIndex(): SessionMeta[] {
  return safeRead<SessionMeta[]>(INDEX_KEY, [])
}

function writeIndex(idx: SessionMeta[]) {
  safeWrite(INDEX_KEY, idx)
  sessionIndex.value = [...idx].sort((a, b) => b.updatedAt - a.updatedAt)
}

function readSession(id: string): PersistedSession {
  const sess = safeRead<PersistedSession>(SESSION_KEY(id), { messages: [], proposals: {} })
  // A reload can interrupt a host request. Don't infer success or retry it.
  for (const proposal of Object.values(sess.proposals ?? {})) {
    // Legacy sessions predate editor binding. Require a new proposal.
    if (proposal.status === 'pending' && proposal.editorSnapshot === undefined) proposal.editorSnapshot = null
    if (proposal.status !== 'applying') continue
    proposal.status = 'accepted'
    proposal.applyError = 'No confirmation received. Check ATLAS before retrying.'
    for (const message of sess.messages ?? []) {
      for (const part of message.parts ?? []) {
        if ('toolCallId' in part && part.toolCallId === proposal.id && part.state === 'input-available') {
          Object.assign(part, { state: 'output-available', output: {
            decision: 'accepted', applied: false, error: proposal.applyError,
          } })
        }
      }
    }
  }
  return {
    messages: sess.messages ?? [],
    proposals: sess.proposals ?? {},
    activePlan: sess.activePlan ?? sess.activeChecklist ?? null,
    planHistory: Array.isArray(sess.planHistory)
      ? sess.planHistory
      : Array.isArray(sess.checklistHistory)
        ? sess.checklistHistory
        : [],
    asks: sess.asks ?? {},
  }
}

function writeSession(id: string, sess: PersistedSession) {
  safeWrite(SESSION_KEY(id), sess)
}

function deleteSession(id: string) {
  if (memory) {
    memory.delete(SESSION_KEY(id))
    return
  }
  if (typeof localStorage === 'undefined') return
  try { localStorage.removeItem(scoped(SESSION_KEY(id))) } catch { /* noop */ }
}

function newSessionId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function deriveTitle(messages: UIMessage[]): string {
  for (const m of messages) {
    if (m.role === 'user') {
      const parts = (m.parts ?? []) as Array<{ type?: string; text?: string }>
      for (const p of parts) {
        if (isAttachmentPart(p)) continue
        if (p.type === 'text' && typeof p.text === 'string' && p.text.trim()) {
          const t = p.text.trim().replace(/\s+/g, ' ')
          return t.length > 60 ? t.slice(0, 57) + '…' : t
        }
      }
    }
  }
  return 'New chat'
}

let chatInstance: Chat<UIMessage> | null = null
let persistence = effectScope(true)

// Dispose subscriptions before resetting shared refs. Old streams and delayed
// tool calls must never write into another editor's chat or launch a new POST.
export function configureConversation(next: StudySession | null, path?: string, forget = false, account?: string | null) {
  const target = chatPath(path)
  if (!forget && atlasAccount === account && next === studyScope && endpoint === target) return false
  flushSession?.()
  persistence.stop()
  persistence = effectScope(true)
  flushSession = undefined
  const previous = chatInstance
  chatInstance = null
  void previous?.stop()
  clearProposalTimers()
  appliedPlanTemplateCallIds.clear()
  advertisedBrowserTools.clear()
  disarmAutoSend()
  autoSendSuppressed = resumeAfterDecision = false
  activeSessionId.value = ''
  sessionIndex.value = []
  sessionSourceKey.value = sessionRouteContext.value = sessionToken.value = null
  lastNavigation.value = null
  tokenProvider = _hostBus = hostApplyProposal = null
  proposals.value = {}
  asks.value = {}
  maxStepsReached.value = false
  resetPlans()
  if (forget || target !== endpoint) histories.clear()
  turnEditor = undefined
  atlasAccount = account
  studyScope = next
  endpoint = target
  memory = account === null ? new Map() : undefined
  if (next) {
    memory = histories.get(next) ?? new Map()
    histories.set(next, memory)
  }
  autoApproveProposals.value = safeRead<boolean>(AUTO_APPROVE_KEY, false) === true
  return true
}

function ensureActiveSession(): string {
  let active = safeRead<string>(ACTIVE_KEY, '')
  const idx = readIndex()
  sessionIndex.value = [...idx].sort((a, b) => b.updatedAt - a.updatedAt)
  if (!active || !idx.some(s => s.id === active)) {
    if (idx.length > 0) {
      active = idx[0].id
    } else {
      active = newSessionId()
      const meta: SessionMeta = { id: active, title: 'New chat', updatedAt: Date.now() }
      writeIndex([...idx, meta])
    }
    safeWrite(ACTIVE_KEY, active)
  }
  activeSessionId.value = active
  return active
}

// Throttle full-history writes during streaming and flush on page exit.
export const PERSIST_INTERVAL_MS = 1000

let flushSession: (() => void) | undefined
function attachPersistence(chat: Chat<UIMessage>) {
  const persistAll = () => {
    const id = activeSessionId.value
    if (!id) return
    const snap = snapshotPlans()
    writeSession(id, {
      // localStorage holds a placeholder per attachment; the content goes to
      // IndexedDB (attachment-store.ts), which has room for it.
      messages: memory ? chat.messages : stripAttachmentsForStorage(JSON.parse(JSON.stringify(chat.messages)) as UIMessage[]),
      proposals: proposals.value,
      activePlan: snap.active,
      planHistory: snap.history,
      asks: asks.value,
    })
    if (!memory) void saveAttachments(scoped(id), chat.messages)
    const msgs = chat.messages
    const idx = readIndex()
    const next: SessionMeta[] = idx.some(s => s.id === id)
      ? idx.map(s => (s.id === id ? { ...s, title: deriveTitle(msgs), updatedAt: Date.now() } : s))
      : [...idx, { id, title: deriveTitle(msgs), updatedAt: Date.now() }]
    writeIndex(next)
  }
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null }
    persistAll()
  }
  flushSession = () => { if (timer) flush() }
  // Schedule synchronously so a same-tick switch can flush pending state.
  // Throttle with a trailing write: during a long stream this still saves
  // once a second, where a debounce would wait for the stream to stop.
  const schedulePersist = () => {
    if (timer) return
    timer = setTimeout(() => { timer = null; persistAll() }, PERSIST_INTERVAL_MS)
  }
  watch(
    () => chat.messages,
    msgs => {
      // Intercept select_plan_template server-tool output (a message part, not
      // an onToolCall event) and instantiate the gated plan card.
      applyPendingPlanTemplates(msgs)
      if (activeSessionId.value) schedulePersist()
    },
    // One level is enough: the SDK replaces a changed message with a new
    // object at its index, and appends new ones.
    { deep: 1, flush: 'sync' }
  )
  watch(proposals, schedulePersist, { deep: true, flush: 'sync' })
  watch(activePlan, schedulePersist, { deep: true, flush: 'sync' })
  watch(planHistory, schedulePersist, { deep: true, flush: 'sync' })
  watch(asks, schedulePersist, { deep: true, flush: 'sync' })
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flush)
    const onHidden = () => { if (document.visibilityState === 'hidden') flush() }
    document.addEventListener('visibilitychange', onHidden)
    onScopeDispose(() => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onHidden)
    })
  }
}

function resolveMaxAutoSteps(): number {
  const DEFAULT = 50
  const parse = (raw: unknown): number | null => {
    if (typeof raw !== 'string' && typeof raw !== 'number') return null
    const n = typeof raw === 'number' ? raw : parseInt(raw, 10)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  // Runtime override (dev convenience). Set with
  //   localStorage.setItem('pythiaMaxAutoSteps', '25')
  // in DevTools, then refresh — no rebuild needed.
  if (typeof localStorage !== 'undefined') {
    const ls = parse(localStorage.getItem('pythiaMaxAutoSteps'))
    if (ls !== null) return ls
  }
  // Build-time env var, baked in by Vite (prefix VITE_* so it's exposed
  // to the bundle). Set in docker-compose.yml or your shell when
  // building the plugin.
  const env = parse(import.meta.env?.VITE_PYTHIA_MAX_AUTO_STEPS)
  if (env !== null) return env
  return DEFAULT
}

import { locateGroup } from './locate-group'
export { locateGroup }

export interface ProposalResolver {
  addToolResult: (r: { tool: string; toolCallId: string; output: unknown }) => void
}

// Set while a typed message is dismissing pending proposals, so resolving
// those tool calls doesn't auto-fire a second request alongside the user's.
// Cleared by the sender once its own request is under way.
let autoSendSuppressed = false
export function clearAutoSendSuppression(): void { autoSendSuppressed = false }

// A proposal followed by summary text can finish with stop. Resume once when the user
// decides.
let resumeAfterDecision = false
export function markUserDecided(): void { resumeAfterDecision = true }

// Block user sends between automatic continuation and the SDK entering streaming state.
// Concurrent requests corrupt the active response.
let autoSendArmed = false
let autoSendArmedAt = 0
export function isAutoSendArmed(): boolean {
  // Never block forever: if the request never materialised, disarm.
  if (autoSendArmed && Date.now() - autoSendArmedAt > 8000) autoSendArmed = false
  return autoSendArmed
}
export function disarmAutoSend(): void { autoSendArmed = false }

const PROPOSAL_TIMEOUT_MS = 10 * 60 * 1000 // 10 minutes
const proposalTimers = new Map<string, ReturnType<typeof setTimeout>>()

function clearProposalTimers() {
  for (const t of proposalTimers.values()) clearTimeout(t)
  proposalTimers.clear()
}

export function recordProposal(
  toolCall: { toolCallId: string; toolName: string; input: unknown },
  deps: ProposalResolver,
  groupInfo?: { groupId?: string; groupIndex?: number }
): void {
  const groupId = groupInfo?.groupId
  const groupIndex = groupInfo?.groupIndex
  proposals.value[toolCall.toolCallId] = {
    id: toolCall.toolCallId,
    toolName: toolCall.toolName,
    args: (toolCall.input ?? {}) as ProposalState['args'],
    editorSnapshot: turnEditor,
    status: 'pending',
    groupId,
    groupIndex,
  }
  // Timeout fallback: if the user closes the panel without deciding, the
  // model would otherwise be stuck waiting on this tool-result forever.
  // After 10 minutes, stub a pending decision so the loop terminates.
  const t = setTimeout(() => {
    if (proposals.value[toolCall.toolCallId]?.status === 'pending') {
      deps.addToolResult({
        tool: toolCall.toolName,
        toolCallId: toolCall.toolCallId,
        output: {
          decision: 'pending',
          timeout: true,
          instruction:
            'The user has not decided within 10 minutes. End your turn with a brief recap; they can act on the proposal card later.',
        },
      })
    }
    proposalTimers.delete(toolCall.toolCallId)
  }, PROPOSAL_TIMEOUT_MS)
  proposalTimers.set(toolCall.toolCallId, t)
}

let autoQueue: Promise<void> | undefined

// Record every proposal immediately. Serialize automatic host calls in
// arrival order. Toggling approval later must not accept existing cards.
export function recordAndMaybeAutoAccept(
  toolCall: { toolCallId: string; toolName: string; input: unknown },
  deps: ProposalResolver,
  groupInfo?: { groupId?: string; groupIndex?: number }
): void {
  recordProposal(toolCall, deps, groupInfo)
  if (!autoApproveProposals.value) return
  const id = toolCall.toolCallId
  const proposal = proposals.value[id]
  const apply = async () => {
    if (proposals.value[id] !== proposal || proposal.status !== 'pending') return
    // Leave dependent edits pending for manual review after an earlier failure.
    if (proposal.groupId && Object.values(proposals.value).some(
      item => item.groupId === proposal.groupId && item.applyError
    )) return
    await acceptProposal(id, deps)
  }
  const current = autoQueue ? autoQueue.then(apply) : apply()
  autoQueue = current
  const release = () => { if (autoQueue === current) autoQueue = undefined }
  void current.then(release, release)
}

export function resolveProposal(
  toolCallId: string,
  decision: 'accepted' | 'rejected',
  deps: ProposalResolver,
  result?: { id?: number | string; name?: string; failed?: boolean; error?: string }
): void {
  const p = proposals.value[toolCallId]
  if (!p) return
  const timer = proposalTimers.get(toolCallId)
  if (timer) { clearTimeout(timer); proposalTimers.delete(toolCallId) }
  // Own the status transition here rather than trusting every caller to set it
  // first: a resolved tool call left marked 'pending' would be resolved a
  // second time by dismissPendingProposals on the next typed message.
  p.status = decision
  // Without this the model heard "accepted" for a save WebAPI had refused, and
  // went looking for an existing artifact with the same name, which in a shared
  // instance belongs to someone else.
  const failedBits =
    decision === 'accepted' && result?.failed
      ? {
          applied: false,
          error: result.error || 'ATLAS could not apply this change.',
          instruction:
            `The user accepted, but ATLAS could not apply it: ${result.error ?? 'no reason given'}. ` +
            'Do not assume it took effect, and do not adopt an existing artifact found by name in its place; ' +
            'it may belong to someone else. Fix the cause and propose the step again, or tell the user what went wrong.',
        }
      : null
  if (failedBits) p.applyError = failedBits.error
  const savedBits = failedBits ??
    (decision === 'accepted' && result && result.id != null
      ? {
          savedId: result.id,
          savedName: result.name,
          instruction:
            `Accepted. The artifact was saved with id ${result.id}` +
            (result.name ? ` ("${result.name}")` : '') +
            `. Use this id when referencing it in later tools (e.g. create_pathway targetCohorts/eventCohorts, create_characterization cohorts/featureAnalyses). Continue your plan.`,
        }
      : {
          instruction:
            decision === 'accepted'
              ? 'The user accepted your proposal. Continue your turn — propose the next step or summarise.'
              : 'The user rejected your proposal. Ask one clarifying question or propose an alternative; do not re-propose the same thing.',
        })
  markUserDecided()
  deps.addToolResult({
    tool: p.toolName,
    toolCallId,
    output: { decision, ...savedBits },
  })
}

// Resolve outstanding proposals and questions before a new user message. The provider
// rejects histories with missing tool results.
export async function dismissPendingProposals(deps: ProposalResolver): Promise<number> {
  let dismissed = 0
  const writes: unknown[] = []
  autoSendSuppressed = true
  for (const p of Object.values(proposals.value)) {
    if (p.status !== 'pending') continue
    const timer = proposalTimers.get(p.id)
    if (timer) { clearTimeout(timer); proposalTimers.delete(p.id) }
    p.status = 'dismissed'
    writes.push(deps.addToolResult({
      tool: p.toolName,
      toolCallId: p.id,
      output: {
        decision: 'dismissed',
        instruction:
          'The user replied in chat instead of deciding on this proposal. ' +
          'Treat it as NOT applied and follow their message instead; re-propose ' +
          'only if their message still calls for it.',
      },
    }))
    dismissed++
  }
  // addToolResult is async (AI SDK 6 queues it on an internal job executor);
  // let the writes land before the caller sends its message.
  await Promise.all(writes)
  if (dismissed === 0) autoSendSuppressed = false
  return dismissed
}

// Manual and automatic approvals share the same ATLAS apply result and plan updates.
export async function acceptProposal(
  toolCallId: string,
  deps: ProposalResolver
): Promise<void> {
  const p = proposals.value[toolCallId]
  if (!p || p.status !== 'pending') return
  if (applyingProposal.value) return
  p.status = 'applying'
  let result: { id?: number | string; name?: string; failed?: boolean; error?: string } | undefined
  if (_hostBus) {
    try {
      const expected = p.editorSnapshot
      const before = expected ? await getShellContext(_hostBus) : null
      if (expected !== undefined) {
        if (!before || expected !== editorSnapshot(before)) {
          throw new Error('ATLAS editor or source changed or could not be verified. Check the open cohort and request a new proposal.')
        }
        if (proposals.value[toolCallId] !== p) return
      }
      const applied = await _hostBus.request<CapabilityApplyResult>('capability.apply', {
        name: p.toolName,
        args: p.args,
      })
      if (applied?.applied) {
        result = { id: applied.id, name: applied.name }
        if (before) {
          // An accepted edit changes the editor summary. Advance only its
          // own batch, leaving unrelated pending proposals bound as before.
          const after = await getShellContext(_hostBus)
          const next = editorIdentity(before) === editorIdentity(after) ? editorSnapshot(after) : null
          if (proposals.value[toolCallId] !== p) return
          turnEditor = next
          for (const other of Object.values(proposals.value)) {
            if (p.groupId && other.groupId === p.groupId && other.status === 'pending' &&
                other.editorSnapshot === expected) other.editorSnapshot = next
          }
        }
        if (proposals.value[toolCallId] === p && applied.kind) markStepProgress(applied.kind, 'done')
      } else {
        result = { failed: true, error: applied?.error }
      }
    } catch (error) {
      result = { failed: true, error: error instanceof Error ? error.message : 'ATLAS did not confirm the change.' }
    }
  } else {
    result = { failed: true, error: 'ATLAS is unavailable.' }
  }
  // A late host response must not resolve a different session's proposal.
  if (proposals.value[toolCallId] === p) resolveProposal(toolCallId, 'accepted', deps, result)
}

// Template results arrive through the message stream. Deduplicate by toolCallId because
// the watcher runs on every update.
const appliedPlanTemplateCallIds = new Set<string>()

export function scanForPlanTemplateOutput(
  messages: ReadonlyArray<UIMessage>,
  seen: Set<string>,
  apply: (payload: GatedPlanPayload) => void
): void {
  for (const m of messages) {
    if (m.role !== 'assistant' || !Array.isArray(m.parts)) continue
    for (const part of m.parts) {
      const p = part as {
        type?: string
        state?: string
        toolCallId?: string
        output?: unknown
      }
      if (p.type !== 'tool-select_plan_template') continue
      if (p.state !== 'output-available') continue
      const id = p.toolCallId ?? ''
      if (id && seen.has(id)) continue
      const out = p.output
      if (out && typeof out === 'object' && 'steps' in (out as object)) {
        apply(out as GatedPlanPayload)
        if (id) seen.add(id)
      }
    }
  }
}

export function applyPendingPlanTemplates(messages: ReadonlyArray<UIMessage>): void {
  scanForPlanTemplateOutput(messages, appliedPlanTemplateCallIds, payload => {
    applyGatedPlan(payload)
  })
}

// Mark restored template results as seen so the watcher cannot reset saved plan progress.
export function collectPlanTemplateCallIds(messages: readonly unknown[]): string[] {
  const ids: string[] = []
  for (const m of (messages ?? []) as Array<{ parts?: unknown[] }>) {
    for (const part of (m?.parts ?? []) as Array<Record<string, unknown>>) {
      if (part?.type === 'tool-select_plan_template' && part?.state === 'output-available'
          && typeof part?.toolCallId === 'string') {
        ids.push(part.toolCallId as string)
      }
    }
  }
  return ids
}

export function getChatInstance(): Chat<UIMessage> {
  if (chatInstance) return chatInstance
  const id = ensureActiveSession()
  const persisted = readSession(id)
  proposals.value = persisted.proposals
  asks.value = persisted.asks ?? {}
  restorePlans({
    active: persisted.activePlan ?? null,
    history: persisted.planHistory ?? [],
  })
  // Seed before attaching the watcher to avoid replaying restored plans.
  appliedPlanTemplateCallIds.clear()
  for (const cid of collectPlanTemplateCallIds(persisted.messages)) appliedPlanTemplateCallIds.add(cid)

  const transport: DefaultChatTransport<UIMessage> = new DefaultChatTransport<UIMessage>({
    api: endpoint,
    // The SDK may resolve credentials after the host has revoked access.
    fetch: (url, init) => {
      if (chat !== chatInstance || (studyScope && currentStudy() !== studyScope)) {
        throw Error('Conversation has ended')
      }
      return fetch(url, { ...init, redirect: 'error' })
    },
    headers: async () => {
      // Always re-read the token at request time. Atlas3 refreshes JWTs in
      // the background, so a cached value goes stale and causes 401s on
      // long-lived sessions.
      const live = tokenProvider ? await tokenProvider() : null
      const token = studyScope && tokenProvider ? live : live || sessionToken.value
      if (studyScope && !token) throw Error('Sign in to use the study advisor')
      const h: Record<string, string> = {}
      if (token) h['Authorization'] = `Bearer ${token}`
      return h
    },
    body: () => {
      if (chat !== chatInstance) throw Error('Conversation has ended')
      return buildAgentRequestBody(
        sessionSourceKey.value,
        sessionRouteContext.value,
        activePlan.value,
        snapshotBrowserTools(),
      )
    },
  })

  // Count tool calls because the SDK appends continuations to one message and the stream
  // omits step boundaries.
  const MAX_AUTO_STEPS = resolveMaxAutoSteps()
  // Use the last finish reason to decide whether to continue. Without step boundaries the
  // SDK can mistake earlier tool calls for a pending step.
  let lastFinishReason: string | undefined
  const sendAutomaticallyWithCap: NonNullable<ConstructorParameters<typeof Chat<UIMessage>>[0]['sendAutomaticallyWhen']> = ({ messages }) => {
    // Suppress auto-continuation on dismissal because the user's message starts the next
    // turn.
    if (chat !== chatInstance || autoSendSuppressed) return false
    // The user just accepted/rejected a card: resume the turn they unblocked.
    if (resumeAfterDecision) {
      if (!lastAssistantMessageIsCompleteWithToolCalls({ messages })) return false
      resumeAfterDecision = false
      autoSendArmed = true
      autoSendArmedAt = Date.now()
      return true
    }
    if (lastFinishReason !== 'tool-calls') return false
    if (!lastAssistantMessageIsCompleteWithToolCalls({ messages })) return false
    const last = messages[messages.length - 1]
    if (!last || last.role !== 'assistant' || !Array.isArray(last.parts)) return false
    let toolCallCount = 0
    for (const p of last.parts) {
      const t = (p as { type?: string }).type
      if (t === 'tool-input-available') {
        toolCallCount += 1
      } else if (typeof t === 'string' && t.startsWith('tool-') && t !== 'tool-output-available') {
        toolCallCount += 1
      }
    }
    if (toolCallCount < MAX_AUTO_STEPS) {
      autoSendArmed = true
      autoSendArmedAt = Date.now()
      return true
    }
    // Model wanted to keep calling tools but we hit the cap — surface the
    // "Continue?" affordance so the user can choose to extend the budget.
    maxStepsReached.value = true
    return false
  }

  const chat = new Chat<UIMessage>({
    transport,
    messages: persisted.messages,
    sendAutomaticallyWhen: sendAutomaticallyWithCap,
    onFinish: ({ finishReason }) => {
      if (chat !== chatInstance) return
      lastFinishReason = finishReason
      autoSendArmed = false
    },
    onToolCall: ({ toolCall }: { toolCall: { toolCallId: string; toolName: string; input: unknown } }) => {
      if (chat !== chatInstance) return
      if (studyScope && (toolCall.toolName === 'navigate_to' || CLIENT_SIDE_TOOLS.has(toolCall.toolName))) {
        chat.addToolResult({ tool: toolCall.toolName, toolCallId: toolCall.toolCallId,
          output: { success: false, error: 'ATLAS actions are unavailable in study mode. Use study proposals.' } })
        return
      }
      if (toolCall.toolName === 'navigate_to') {
        void handleNavigateTool(
          { toolCallId: toolCall.toolCallId, input: toolCall.input },
          { addToolResult: (r) => chat.addToolResult(r) }
        )
        return
      }
      if (isPlanTool(toolCall.toolName)) {
        // The messages watch applies a selected plan only after this handler runs.
        applyPendingPlanTemplates(chat.messages)
        const result = applyPlanToolCall(toolCall.toolName, toolCall.input)
        chat.addToolResult({
          tool: toolCall.toolName,
          toolCallId: toolCall.toolCallId,
          output: result,
        })
        return
      }
      if (toolCall.toolName === 'ask_user') {
        const args = (toolCall.input ?? {}) as {
          question?: unknown
          options?: unknown
          allowCustom?: unknown
        }
        const optionsRaw = Array.isArray(args.options) ? args.options : []
        const options: AskState['options'] = optionsRaw
          .map((o: unknown) => {
            const oo = o as { id?: unknown; label?: unknown; description?: unknown }
            const id = typeof oo.id === 'string' ? oo.id : ''
            const label = typeof oo.label === 'string' ? oo.label : ''
            if (!id || !label) return null
            return {
              id,
              label,
              description: typeof oo.description === 'string' ? oo.description : undefined,
            }
          })
          .filter((o): o is NonNullable<typeof o> => o !== null)
        const { groupId, groupIndex } = locateGroup(chat.messages, toolCall.toolCallId)
        asks.value[toolCall.toolCallId] = {
          id: toolCall.toolCallId,
          question: typeof args.question === 'string' ? args.question : '',
          options,
          allowCustom: !!args.allowCustom,
          status: 'pending',
          groupId,
          groupIndex,
        }
        chat.addToolResult({
          tool: toolCall.toolName,
          toolCallId: toolCall.toolCallId,
          output: {
            success: true,
            presented: true,
            awaitingUserChoice: true,
            instruction:
              'The question has been shown to the user as clickable options. STOP calling tools. End your turn with a one-line preamble; the user will pick an option and the next user message will be their answer.',
          },
        })
        return
      }
      if (CLIENT_SIDE_TOOLS.has(toolCall.toolName)) {
        // Return a correction to the model if a proposal skips a required plan step.
        const kind = proposalKind(toolCall.toolName, (toolCall.input ?? {}) as Record<string, unknown>)
        if (kind) {
          const gate = gateProposal(kind)
          if (!gate.ok) {
            chat.addToolResult({
              tool: toolCall.toolName,
              toolCallId: toolCall.toolCallId,
              output: { instruction: gate.reason },
            })
            return
          }
        }
        const { groupId, groupIndex } = locateGroup(chat.messages, toolCall.toolCallId)
        recordAndMaybeAutoAccept(
          { toolCallId: toolCall.toolCallId, toolName: toolCall.toolName, input: toolCall.input },
          { addToolResult: (r) => chat.addToolResult(r) },
          { groupId, groupIndex }
        )
        return
      }
      // Built-in client tools returned above. A remaining call is either a
      // browser tool advertised with the request, or a server tool whose
      // result arrives on the stream and must not be touched here.
      dispatchBrowserToolCall(toolCall, { addToolResult: (r) => { if (chat === chatInstance) chat.addToolResult(r) } })
    },
  })

  persistence.run(() => attachPersistence(chat))
  chatInstance = chat
  // Expired files go first, so a chat untouched for 30 days opens without them.
  if (!memory) void pruneOldAttachments().then(() => chatInstance === chat ? restoreSessionAttachments(id) : undefined)
  return chat
}

// Restore files into the latest messages only if the same chat is still open.
async function restoreSessionAttachments(id: string): Promise<void> {
  const chat = chatInstance
  if (!chat) return
  const restored = await restoreAttachments(scoped(id), chat.messages)
  if (!restored || activeSessionId.value !== id || chatInstance !== chat) return
  const byId = new Map(restored.map(m => [m.id, m]))
  chat.messages = chat.messages.map(m => {
    const r = byId.get(m.id)
    if (!r || r.parts.length !== m.parts.length) return m
    return { ...m, parts: m.parts.map((p, i) => (attachmentOf(p)?.info.unavailable ? r.parts[i] : p)) }
  })
}

// Keep the SDK and its tool results on the same chat until ATLAS answers.
function leaveSession() {
  if (applyingProposal.value) return false
  if (activeSessionId.value) flushSession?.()
  autoSendSuppressed = false
  resumeAfterDecision = false
  disarmAutoSend()
  return true
}

export function newChat() {
  if (!leaveSession()) return
  turnEditor = undefined
  clearProposalTimers()
  appliedPlanTemplateCallIds.clear()
  const id = newSessionId()
  safeWrite(ACTIVE_KEY, id)
  activeSessionId.value = id
  proposals.value = {}
  asks.value = {}
  maxStepsReached.value = false
  resetPlans()
  if (chatInstance) chatInstance.messages = []
  // Add the empty session to the index so the picker shows it; it gets a
  // real title once the user sends the first message.
  const idx = readIndex()
  writeIndex([...idx, { id, title: 'New chat', updatedAt: Date.now() }])
}

export function switchToSession(id: string) {
  if (memory && !sessionIndex.value.some(item => item.id === id)) return
  if (id === activeSessionId.value || !leaveSession()) return
  clearProposalTimers()
  const persisted = readSession(id)
  turnEditor = null
  safeWrite(ACTIVE_KEY, id)
  activeSessionId.value = id
  proposals.value = persisted.proposals
  asks.value = persisted.asks ?? {}
  maxStepsReached.value = false
  restorePlans({
    active: persisted.activePlan ?? null,
    history: persisted.planHistory ?? [],
  })
  // Seed before assignment because replacing messages triggers the plan watcher.
  appliedPlanTemplateCallIds.clear()
  for (const cid of collectPlanTemplateCallIds(persisted.messages)) appliedPlanTemplateCallIds.add(cid)
  if (chatInstance) chatInstance.messages = persisted.messages
  if (!memory) void restoreSessionAttachments(id)
}

export function deleteChatSession(id: string) {
  const deletingCurrent = activeSessionId.value === id
  if (deletingCurrent && applyingProposal.value) return
  // Do not flush a deleted chat back into the index during the switch.
  if (deletingCurrent) activeSessionId.value = ''
  deleteSession(id)
  if (!memory) void deleteAttachments(scoped(id))
  const idx = readIndex().filter(s => s.id !== id)
  writeIndex(idx)
  if (deletingCurrent) {
    if (idx.length > 0) {
      switchToSession(idx[0].id)
    } else {
      newChat()
    }
  }
}

// Send a new message to continue after the cap. The runtime has no resume endpoint.
export function continueChat(): void {
  if (!chatInstance) return
  maxStepsReached.value = false
  void chatInstance.sendMessage({ text: 'continue' })
}

export function clearCurrentSession() {
  if (applyingProposal.value) return
  clearProposalTimers()
  appliedPlanTemplateCallIds.clear()
  if (chatInstance) chatInstance.messages = []
  proposals.value = {}
  asks.value = {}
  maxStepsReached.value = false
  resetPlans()
  const id = activeSessionId.value
  if (id) {
    if (!memory) void deleteAttachments(scoped(id))
    writeSession(id, {
      messages: [],
      proposals: {},
      activePlan: null,
      planHistory: [],
      asks: {},
    })
    const idx = readIndex().map(s =>
      s.id === id ? { ...s, title: 'New chat', updatedAt: Date.now() } : s
    )
    writeIndex(idx)
  }
}
