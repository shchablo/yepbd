import { Design, Layout, Metadata, Point, Viewport } from './model.js';
export const emptyLayout = (): Layout => ({ positions: Object.create(null), collapsed: Object.create(null), routes: Object.create(null) });
export const emptyMetadata = (): Metadata => ({ version: 1, modules: Object.create(null) });
export function record(x: unknown): x is Record<string, unknown> { return !!x && typeof x === 'object' && !Array.isArray(x); }
export function point(x: unknown): x is Point { return record(x) && typeof x.x === 'number' && typeof x.y === 'number' && Number.isFinite(x.x) && Number.isFinite(x.y) && Math.abs(x.x) <= 1e7 && Math.abs(x.y) <= 1e7; }
export function viewport(x: unknown): x is Viewport { return point(x) && record(x) && typeof x.zoom === 'number' && x.zoom >= 0.05 && x.zoom <= 8; }
const exact = (x: Record<string, unknown>, keys: string[]) => Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const metadataPoint = (x: unknown): x is Point => point(x) && record(x) && exact(x, ['x', 'y']);
export function parseMetadata(text: string): Metadata { const x: unknown = JSON.parse(text); if (!record(x) || x.version !== 1 || !record(x.modules) || !exact(x, ['version', 'modules']))
    throw Error('Unsupported or invalid metadata version'); const out = emptyMetadata(); for (const [name, value] of Object.entries(x.modules)) {
    if (!record(value) || !record(value.positions) || !record(value.collapsed) || !record(value.routes) || !exact(value, ['positions', 'collapsed', 'routes']))
        throw Error('Invalid layout');
    const l = emptyLayout();
    for (const [k, v] of Object.entries(value.positions)) {
        if (!metadataPoint(v))
            throw Error('Invalid position');
        l.positions[k] = { x: v.x, y: v.y };
    }
    for (const [k, v] of Object.entries(value.collapsed)) {
        if (typeof v !== 'boolean')
            throw Error('Invalid collapse override');
        l.collapsed[k] = v;
    }
    for (const [k, v] of Object.entries(value.routes)) {
        if (!Array.isArray(v) || v.length > 100 || !v.every(metadataPoint))
            throw Error('Invalid route');
        l.routes[k] = v.map(p => ({ x: p.x, y: p.y }));
    }
    out.modules[name] = l;
} return out; }
export function serializeMetadata(m: Metadata): string { const sorted = <T>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)); const modules = Object.fromEntries(Object.entries(m.modules).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, l]) => [k, { positions: sorted(l.positions), collapsed: sorted(l.collapsed), routes: sorted(l.routes) }])); return JSON.stringify({ version: 1, modules }, null, 2) + '\n'; }
export const groupKey = (node: string, group: string) => JSON.stringify([node, group]);
export const routeKey = (net: string, port: string) => JSON.stringify([net, port]);
export function pruneLayout(l: Layout, d: Design): Layout { const out = emptyLayout(), nodes = new Set(d.nodes.map(n => n.id)), groups = new Set(d.nodes.flatMap(n => n.ports.filter(p => p.group).map(p => groupKey(n.id, p.group!)))), routes = new Set(d.nets.flatMap(n => n.endpoints.map(e => routeKey(n.id, e.port)))); for (const [k, v] of Object.entries(l.positions))
    if (nodes.has(k))
        out.positions[k] = v; for (const [k, v] of Object.entries(l.collapsed))
    if (groups.has(k))
        out.collapsed[k] = v; for (const [k, v] of Object.entries(l.routes))
    if (routes.has(k))
        out.routes[k] = v; return out; }
// Greedy wildcard matcher: no regex compilation/backtracking on workspace-controlled patterns.
export function wildcard(pattern: string, value: string): boolean {
    let p = 0, v = 0, star = -1, restart = 0;
    while (v < value.length) {
        if (p < pattern.length && (pattern[p] === '?' || pattern[p] === value[v] && pattern[p] !== '*')) { p++; v++; }
        else if (pattern[p] === '*') { star = p++; restart = v; }
        else if (star >= 0) { p = star + 1; v = ++restart; }
        else return false;
    }
    while (pattern[p] === '*') p++;
    return p === pattern.length;
}
export function masked(type: string | undefined, member: string, masks: Record<string, string[]>): boolean {
    return !!type && Object.entries(masks).some(([t, ps]) => wildcard(t, type) && ps.some(p => wildcard(p, member)));
}
// Recovery contains visualization metadata only, never source text or connectivity.
export interface Draft { metadata: string; baseline?: string; }
export function readDraft(value: unknown): Draft | undefined {
    if (!record(value) || typeof value.metadata !== 'string' || value.metadata.length > 2000000 ||
        (value.baseline !== undefined && (typeof value.baseline !== 'string' || !/^[a-f0-9]{64}$/.test(value.baseline)))) return;
    try { parseMetadata(value.metadata); return {metadata: value.metadata, baseline: value.baseline}; } catch { return undefined; }
}
