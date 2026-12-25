import { execFileSync } from 'node:child_process'

// Read access to the generated cohort rows. WebAPI only reports counts per
// cohort (no intersection), so comparing who is in two cohorts needs the
// results table itself. psql runs inside the compose stack's ATLAS Postgres
// container, which publishes no port: against that database itself for the
// bundled Eunomia source, and over the network to the source's own database
// (host, port, user and password from WebAPI's source table) for any other.
// When that is unavailable the comparison is inconclusive.

const PROJECT = process.env.PYTHIA_E2E_COMPOSE_PROJECT || 'atlas3-trex'
// Hostnames that mean "the ATLAS Postgres container itself".
const LOCAL_HOSTS = new Set(['broadsea-atlasdb', 'atlas3-postgres', 'localhost', '127.0.0.1'])

interface Target { host?: string; port?: string; database: string; user: string; password?: string }

function psql(sql: string, target: Target = { database: 'postgres', user: 'postgres' }): string {
  const remote = target.host ? ['-h', target.host, '-p', target.port ?? '5432'] : []
  // The password travels in the environment, not on the command line.
  return execFileSync('docker', [
    'compose', '-p', PROJECT, 'exec', '-T', ...(target.password ? ['-e', 'PGPASSWORD'] : []), 'atlas3-postgres',
    'psql', ...remote, '-U', target.user, '-d', target.database, '-t', '-A', '-c', sql,
  ], {
    encoding: 'utf8', timeout: 300_000, stdio: ['ignore', 'pipe', 'pipe'],
    // Episode lists on a full-size CDM run to megabytes.
    maxBuffer: 512 * 1024 * 1024,
    env: target.password ? { ...process.env, PGPASSWORD: target.password } : process.env,
  }).trim()
}

const sources = new Map<string, { schema: string; target: Target } | null>()

function source(sourceKey: string) {
  if (sources.has(sourceKey)) return sources.get(sourceKey)!
  let found: { schema: string; target: Target } | null = null
  try {
    const key = sourceKey.replace(/'/g, "''")
    const row = psql(`select d.table_qualifier, s.source_connection, coalesce(s.username, ''), coalesce(s.password, '') from webapi.source s join webapi.source_daimon d on d.source_id = s.source_id where s.source_key = '${key}' and d.daimon_type = 2`)
    const [schema, connection, username, password] = row.split('|')
    const url = connection && new URL(connection.replace(/^jdbc:/, ''))
    if (url && /^[A-Za-z_][A-Za-z0-9_]*$/.test(schema) && url.protocol === 'postgresql:') {
      const user = username || url.searchParams.get('user') || 'postgres'
      const pass = password || url.searchParams.get('password') || undefined
      const database = url.pathname.replace(/^\//, '') || 'postgres'
      found = LOCAL_HOSTS.has(url.hostname)
        ? { schema, target: { database, user: 'postgres' } }
        : { schema, target: { host: url.hostname, port: url.port || '5432', database, user, password: pass } }
    }
  } catch {
    found = null
  }
  sources.set(sourceKey, found)
  return found
}

export function resultsDbAvailable(sourceKey: string): boolean {
  return source(sourceKey) !== null
}

export function cohortSubjects(sourceKey: string, cohortId: number): Set<number> {
  const src = source(sourceKey)
  if (!src) throw new Error('results schema not reachable')
  const out = psql(`select distinct subject_id from ${src.schema}.cohort where cohort_definition_id = ${Number(cohortId)}`, src.target)
  return new Set(out ? out.split('\n').map(Number) : [])
}

// One row per cohort episode, as "subject|start|end". Inclusion rules, washout
// windows, event limits and exit strategies change which episodes a cohort has
// (and when they end) even when the same people qualify, so person overlap
// alone cannot score them.
export function cohortEpisodes(sourceKey: string, cohortId: number): Set<string> {
  const src = source(sourceKey)
  if (!src) throw new Error('results schema not reachable')
  const out = psql(`select subject_id || '|' || cohort_start_date || '|' || cohort_end_date from ${src.schema}.cohort where cohort_definition_id = ${Number(cohortId)}`, src.target)
  return new Set(out ? out.split('\n') : [])
}

// The same episodes keyed by start only: did the cohort enter people on the
// same days, whatever its exit strategy?
export const episodeStarts = (episodes: Set<string>) => new Set([...episodes].map(e => e.split('|').slice(0, 2).join('|')))

export function jaccard<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 && b.size === 0) throw new Error('Jaccard is undefined for two empty sets')
  let inter = 0
  for (const x of a) if (b.has(x)) inter++
  return inter / (a.size + b.size - inter)
}
