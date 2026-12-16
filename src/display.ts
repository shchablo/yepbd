import type { Design, Layout, Location } from './model.js';

export const maskKey = (kind: 'net' | 'port' | 'instance', id: string) => JSON.stringify([kind, id]);
export const isMasked = (layout: Layout, key: string) => layout.masks[key] === true;
export interface ListEntry {
    key: string;
    name: string;
    group: string;
    detail: string;
    location?: Location;
    node?: string;
    ports: string[];
}
// Electrical nets and explicit unresolved source references are distinct entries.
// A port already represented by a net is not listed a second time.
export function signalEntries(design: Design): ListEntry[] {
    const attached = new Set<string>();
    const issues = new Map<string, Set<string>>();
    for (const i of design.issues) {
        const k = JSON.stringify([i.owner, i.name]);
        const statuses = issues.get(k) ?? new Set<string>();
        statuses.add(i.status); issues.set(k, statuses);
    }
    const result = design.nets.map(n => {
        const ports = n.endpoints.map(e => e.port);
        ports.forEach(p => attached.add(p));
        const status = n.kind === 'reference' ? 'Source reference · unverified' : n.uncertain ? 'Unknown connectivity' : [...(issues.get(JSON.stringify([design.module, n.name])) ?? [])].join(', ') || 'Resolved';
        return {key: maskKey('net', n.id), name: n.name, group: n.group ?? '', detail: `${n.width === undefined ? '' : `${n.width} bit · `}${status}`, location: n.location, ports};
    });
    for (const node of design.nodes) for (const p of node.ports) if (!attached.has(p.id)) {
        const status = p.status === 'constant' ? `Constant ${p.constant ?? ''}` : p.status === 'open' ? 'Open port' : p.status === 'unknown' ? 'Unknown connectivity' : 'Connected';
        result.push({key: maskKey('port', p.id), name: `${node.name}.${p.name}`, group: node.interfaceInstance ? node.name : p.group ? `${node.name}.${p.group}` : '', detail: `${p.direction} · ${p.width === undefined ? '' : `${p.width} bit · `}${status}`, location: p.location, ports: [p.id]});
    }
    return result;
}
export function instanceEntries(design: Design): ListEntry[] {
    return design.nodes.filter(n => n.kind === 'instance').map(n => ({key: maskKey('instance', n.id), name: n.name, group: '', detail: `${n.type}${n.interfaceInstance ? ' · interface' : n.unresolved ? ' · unresolved' : ''}`, location: n.location, node: n.id, ports: []}));
}
// Shared endpoint remains visible if at least one of its signals is visible.
export function hiddenPorts(entries: ListEntry[], layout: Layout): Set<string> {
    const hidden = new Set<string>(), visible = new Set<string>();
    for (const entry of entries) for (const port of entry.ports) (isMasked(layout, entry.key) ? hidden : visible).add(port);
    for (const port of visible) hidden.delete(port);
    return hidden;
}
