import type { ShellContext } from './shell-bridge'

export function editorIdentity(ctx: ShellContext) {
  const route = ctx.routeContext
  return JSON.stringify([ctx.sourceKey, route?.routeName, route?.routeParams, ctx.route,
    route?.artifact?.kind, route?.artifact?.id, ctx.cohort?.id, ctx.conceptSet?.id])
}

export function editorSnapshot(ctx: ShellContext): string | null {
  if (!ctx.routeContext && !ctx.route && !ctx.cohort && !ctx.conceptSet) return null
  // Include revision fields supplied by newer hosts and summaries from older ones.
  return JSON.stringify([ctx.sourceKey, ctx.routeContext, ctx.route, ctx.cohort, ctx.conceptSet])
}
