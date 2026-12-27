import type { ArtifactKind, RouteContext } from './shell-bridge'
import type { Plan, PlanStepStatus } from './types'
import type { BrowserToolDescriptor } from './browser-tool-registry'

const DEFAULT_ENDPOINT = '/WebAPI/trex/pythia/chat'

export function chatPath(path?: string): string {
  if (path === undefined) return DEFAULT_ENDPOINT
  // No absolute URLs, scheme-relative URLs, encoded separators or dot segments.
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(path)) throw Error('Invalid chat endpoint')
  return path
}

// Map frontend artifact names to WebAPI tool schema names explicitly.
const ARTIFACT_KIND_TO_BACKEND: Record<ArtifactKind, string> = {
  cohort: 'cohort',
  conceptSet: 'concept_set',
  featureAnalysis: 'feature_analysis',
  characterization: 'characterization',
  pathway: 'pathway',
  incidenceRate: 'incidence_rate',
}

export interface AgentPlanPayload {
  document?: string
  steps: Array<{ id: string; label: string; status: PlanStepStatus; required: boolean }>
}

export interface AgentRequestMetadata {
  sourceKey: string | null
  context: {
    route: string
    artifact: { kind: string; id: number | string; name: string } | null
    params: Record<string, string | number>
  } | null
  plan: AgentPlanPayload | null
  clientTools?: { version: 1; tools: BrowserToolDescriptor[] }
}

export interface AgentRequestBody {
  metadata?: AgentRequestMetadata
}

// Omit metadata when no context is available. Trex distinguishes an absent field from an
// empty object.
export function buildAgentRequestBody(
  sourceKey: string | null,
  routeContext: RouteContext | null,
  plan: Plan | null,
  clientTools: BrowserToolDescriptor[] = [],
): AgentRequestBody {
  if (sourceKey == null && routeContext == null && plan == null && clientTools.length === 0) {
    return {}
  }
  return {
    metadata: {
      sourceKey,
      context: routeContext
        ? {
            route: routeContext.routeName,
            artifact: routeContext.artifact
              ? {
                  kind: ARTIFACT_KIND_TO_BACKEND[routeContext.artifact.kind],
                  id: routeContext.artifact.id,
                  name: routeContext.artifact.name,
                }
              : null,
            // Route params name what an artifact summary cannot, e.g. the
            // person and source of an open patient profile.
            params: routeContext.routeParams ?? {},
          }
        : null,
      plan: plan
        ? {
            document: plan.document,
            steps: plan.steps.map(s => ({
              id: s.id,
              label: s.label,
              status: s.status,
              required: s.required ?? false,
            })),
          }
        : null,
      ...(clientTools.length > 0
        ? { clientTools: { version: 1 as const, tools: clientTools } }
        : {}),
    },
  }
}
