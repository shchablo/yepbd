import { Design, Layout, Metadata, Point, Viewport } from './model.js';
export const emptyLayout = (): Layout => ({ positions: Object.create(null), collapsed: Object.create(null), routes: Object.create(null), masks: Object.create(null) });
export const emptyMetadata = (): Metadata => ({ version: 1, modules: Object.create(null) });
export function record(x: unknown): x is Record<string, unknown> { return !!x && typeof x === 'object' && !Array.isArray(x); }
export function point(x: unknown): x is Point { return record(x) && typeof x.x === 'number' && typeof x.y === 'number' && Number.isFinite(x.x) && Number.isFinite(x.y) && Math.abs(x.x) <= 1e7 && Math.abs(x.y) <= 1e7; }
export function viewport(x: unknown): x is Viewport { return point(x) && record(x) && typeof x.zoom === 'number' && x.zoom >= 0.05 && x.zoom <= 8; }
const exact = (x: Record<string, unknown>, keys: string[]) => Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const metadataPoint = (x: unknown): x is Point => point(x) && record(x) && exact(x, ['x', 'y']);
export function parseMetadata(text: string): Metadata { const x: unknown = JSON.parse(text); if (!record(x) || x.version !== 1 || !record(x.modules) || !exact(x, ['version', 'modules']))
    throw Error('Unsupported or invalid metadata version'); const out = emptyMetadata(); for (const [name, value] of Object.entries(x.modules)) {
    if (!record(value) || !record(value.positions) || !record(value.collapsed) || !record(value.routes) || Object.keys(value).some(k => !['positions','collapsed','routes','masks','viewport'].includes(k)) || (value.masks !== undefined && !record(value.masks)) || (value.viewport !== undefined && (!viewport(value.viewport) || Object.keys(value.viewport).length !== 3)))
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
    for (const [k, v] of Object.entries(value.masks ?? {})) {
        if (typeof v !== 'boolean') throw Error('Invalid mask');
        if (v && !k.startsWith('["instance",')) l.masks[k] = true;
    }
    if (viewport(value.viewport)) l.viewport = {...value.viewport};
    out.modules[name] = l;
} return out; }
export function serializeMetadata(m: Metadata): string { const sorted = <T>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)); const modules = Object.fromEntries(Object.entries(m.modules).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, l]) => [k, { positions: sorted(l.positions), collapsed: sorted(l.collapsed), routes: sorted(l.routes), masks: sorted(Object.fromEntries(Object.entries(l.masks).filter(([key])=>!key.startsWith('["instance",')))), ...(l.viewport ? {viewport:l.viewport} : {}) }])); return JSON.stringify({ version: 1, modules }, null, 2) + '\n'; }
export const groupKey = (node: string, group: string) => JSON.stringify([node, group]);
export const sectionKey = (node: string, section: string) => JSON.stringify([node, '@', section]);
export const routeKey = (net: string, port: string) => JSON.stringify([net, port]);
export function pruneLayout(l: Layout, d: Design): Layout { const out = emptyLayout(), nodes = new Set(d.nodes.map(n => n.id)), groups = new Set(d.nodes.flatMap(n => [sectionKey(n.id,'params'), sectionKey(n.id,'signals:left'), sectionKey(n.id,'signals:right'), ...n.ports.filter(p => p.group).map(p => groupKey(n.id, p.group!))])), routes = new Set(d.nets.flatMap(n => n.endpoints.map(e => routeKey(n.id, e.port)))); for (const [k, v] of Object.entries(l.positions))
    if (nodes.has(k))
        out.positions[k] = v; for (const [k, v] of Object.entries(l.collapsed))
    if (groups.has(k))
        out.collapsed[k] = v; for (const [k, v] of Object.entries(l.routes))
    if (routes.has(k))
        out.routes[k] = v;
    if(l.viewport) out.viewport = {...l.viewport};
    // Retain masks across transient source edits and unresolved definitions.
    for (const [k, v] of Object.entries(l.masks)) if (v && !k.startsWith('["instance",')) out.masks[k] = true;
    return out; }
