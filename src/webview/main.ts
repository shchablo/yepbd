import type { Design, Layout, Node, Point, Port, ToHost, ToView, Viewport } from '../model';
import { groupKey, masked, routeKey } from '../layout.js';
declare function acquireVsCodeApi(): {
    postMessage(message: ToHost): void;
};
const api = acquireVsCodeApi(), send = (m: ToHost) => api.postMessage(m);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const svg = document.getElementById('diagram') as unknown as SVGSVGElement;
const world = document.getElementById('world') as unknown as SVGGElement;
const ns = 'http://www.w3.org/2000/svg';
function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs))
    e.setAttribute(k, String(v)); if (text !== undefined)
    e.textContent = text; return e; }
let design: Design | undefined, layout: Layout = { positions: {}, collapsed: {}, routes: {} }, revision = 0, masks: Record<string, string[]> = {}, view: Viewport = { x: 30, y: 30, zoom: 1 }, selected = '', stale = false, initial = true;
const positions = new Map<string, Point>(), sizes = new Map<string, {
    w: number;
    h: number;
}>(), anchors = new Map<string, Point>(), nodeEls = new Map<string, SVGGElement>();
let connections: SVGGElement, blocks: SVGGElement;
let drag: {
    kind: 'node' | 'pan' | 'route';
    id: string;
    start: Point;
    original: Point;
    pointer: number;
    route?: Point[];
    index?: number;
    previousRoute?: Point[];
} | undefined, frame = 0;
const setView = () => world.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.zoom})`);
const screen = (e: PointerEvent | WheelEvent): Point => { const r = svg.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
const local = (e: PointerEvent | WheelEvent): Point => { const p = screen(e); return { x: (p.x - view.x) / view.zoom, y: (p.y - view.y) / view.zoom }; };
const saveView = () => send({ type: 'viewport', viewport: view });
function label(p: Port) { return `${p.direction === 'inout' ? '↔ ' : ''}${p.name}${p.width && p.width > 1 ? ` [${p.width}]` : ''}${p.status === 'constant' ? ` = ${p.constant}` : p.status === 'open' ? ' ○' : p.status === 'unknown' ? ' ?' : ''}`; }
interface Row {
    label: string;
    ports: Port[];
    side: 'left' | 'right';
    key?: string;
    closed?: boolean;
}
function rows(n: Node): Row[] { const out: Row[] = [], groups = new Map<string, Port[]>(); for (const p of n.ports) {
    if (masked(p.interfaceType, p.name.split('.').at(-1)!, masks))
        continue;
    if (p.group) {
        const a = groups.get(p.group) ?? [];
        a.push(p);
        groups.set(p.group, a);
    }
    else
        out.push({ label: label(p), ports: [p], side: n.kind === 'top' ? 'right' : p.direction === 'output' ? 'right' : 'left' });
} for (const [g, ports] of groups) {
    const key = groupKey(n.id, g), closed = layout.collapsed[key] ?? true;
    out.push({ label: `${closed ? '▸' : '▾'} ${g} (${ports[0].interfaceType})`, ports: closed ? ports : [], side: n.kind === 'top' || ports.every(p => p.direction === 'output') ? 'right' : 'left', key, closed });
    if (!closed)
        for (const p of ports)
            out.push({ label: label(p), ports: [p], side: n.kind === 'top' ? 'right' : p.direction === 'output' ? 'right' : 'left' });
} return out; }
function render() {
    if (!design)
        return;
    world.replaceChildren();
    connections = el('g');
    blocks = el('g');
    world.append(connections, blocks);
    anchors.clear();
    nodeEls.clear();
    sizes.clear();
    const currentIds = new Set(design.nodes.map(n => n.id));
    svg.classList.toggle('stale', stale);
    ($('save') as HTMLButtonElement).disabled = !$('dirty').textContent;
    ($('reset') as HTMLButtonElement).disabled = stale || !design.nodes.length;
    // Reserve existing positions first, then append new blocks in a simple grid.
    for (const n of design.nodes) if (layout.positions[n.id]) positions.set(n.id, {...layout.positions[n.id]});
    for (const k of positions.keys())
        if (!currentIds.has(k))
            positions.delete(k);
    const geometry = design.nodes.map(n => {
        const rs = rows(n), left = rs.filter(r => r.side === 'left'), right = rs.filter(r => r.side === 'right');
        const w = Math.min(800, Math.max(230, 20 + Math.max(0, ...left.map(r => r.label.length)) * 7 + Math.max(0, ...right.map(r => r.label.length)) * 7, n.name.length * 8 + 32, n.type.length * 7 + 24)), h = 64 + Math.max(left.length, right.length, 1) * 24;
        sizes.set(n.id, { w, h });
        return {n, left, right, w, h};
    });
    const cellW = geometry.reduce((max,g)=>Math.max(max,g.w),230)+100;
    const cellH = geometry.reduce((max,g)=>Math.max(max,g.h),120)+60;
    const bottom = positions.size ? [...positions].reduce((max,[k,p])=>Math.max(max,p.y+(sizes.get(k)?.h ?? 120)),0)+60 : 0;
    let next = 0;
    for (const {n,left,right,w,h} of geometry) {
        let p = positions.get(n.id);
        if (!p) {
            p = {x: (next % 4) * cellW, y: bottom + Math.floor(next / 4) * cellH};
            next++;
        }
        positions.set(n.id, {...p});
        const g = el('g', { 'class': `node ${n.kind}${selected === n.id ? ' selected' : ''}`, transform: `translate(${p.x} ${p.y})`, 'data-node': n.id });
        nodeEls.set(n.id, g);
        g.append(el('rect', { width: w, height: h, rx: 4 }), el('text', { x: 12, y: 22, 'class': 'node-name' }, n.name), el('text', { x: 12, y: 42, 'class': 'node-type' }, n.type));
        for (const side of ['left', 'right'] as const) {
            const list = side === 'left' ? left : right;
            for (const [j, r] of list.entries()) {
                const x = side === 'left' ? 0 : w, y = 62 + j * 24;
                const line = el('line', { x1: x, x2: x + (side === 'left' ? -10 : 10), y1: y, y2: y, 'class': 'port-line' });
                const text = el('text', { x: x + (side === 'left' ? 12 : -12), y: y + 4, 'text-anchor': side === 'left' ? 'start' : 'end', 'class': r.key ? 'group-label' : 'port-label' }, r.label);
                text.append(el('title', {}, r.label));
                g.append(line, text);
                if (r.key) {
                    text.addEventListener('pointerdown', e => e.stopPropagation());
                    text.addEventListener('click', () => { if (!stale) send({ type: 'collapse', revision, key: r.key!, collapsed: !r.closed }); });
                }
                for (const port of r.ports) {
                    anchors.set(port.id, { x: x + (side === 'left' ? -10 : 10), y });
                }
            }
        }
        blocks.append(g);
        g.addEventListener('pointerdown', e => { if (e.button !== 0 || stale)
            return; e.stopPropagation(); selected = n.id; for (const [id, elem] of nodeEls)
            elem.classList.toggle('selected', id === selected); drag = { kind: 'node', id: n.id, start: local(e), original: { ...positions.get(n.id)! }, pointer: e.pointerId }; svg.setPointerCapture(e.pointerId); });
        g.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); hideMenu(); if (n.kind !== 'instance' || stale)
            return; const menu = $('context'); menu.style.left = `${Math.min(e.clientX, window.innerWidth - 150)}px`; menu.style.top = `${Math.min(e.clientY, window.innerHeight - 35)}px`; menu.hidden = false; ($('goto') as HTMLButtonElement).onclick = () => { hideMenu(); send({ type: 'navigate', revision, node: n.id }); }; });
    }
    drawConnections();
    setView();
    renderIssues();
}
function anchor(node: string, port: string): Point | undefined { const p = positions.get(node), a = anchors.get(port); return p && a ? { x: p.x + a.x, y: p.y + a.y } : undefined; }
function ortho(points: Point[]): string { if (!points.length)
    return ''; let d = `M ${points[0].x} ${points[0].y}`; for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    d += ` H ${b.x} V ${b.y}`;
} return d; }
function drawConnections() { if (!design)
    return; connections.replaceChildren(); for (const net of design.nets) {
    const visible = net.endpoints.flatMap(e => { const p = anchor(e.node, e.port); return p ? [{ ...e, p }] : []; });
    if (visible.length < 2)
        continue;
    const drivers = visible.filter(e => e.role === 'driver' || e.role === 'both');
    const overlap = (a: typeof visible[number], b: typeof visible[number]) => !a.range || !b.range || a.range[0] <= b.range[1] && b.range[0] <= a.range[1];
    const drawn = new Set<string>();
    for (const source of drivers) {
        const others = visible.filter(e => e.port !== source.port && overlap(source, e));
        if (!others.length)
            continue;
        const sourceSide = (anchors.get(source.port)?.x ?? 0) < 0 ? -1 : 1;
        const trunk = { x: source.p.x + 35 * sourceSide, y: source.p.y };
        const stem = el('path', { d: ortho([source.p, trunk]), class: `net${net.uncertain || stale ? ' uncertain' : ''}` });
        connections.append(stem);
        if (others.length > 1)
            connections.append(el('circle', { cx: trunk.x, cy: trunk.y, r: 3, class: 'junction' }));
        for (const target of others) {
            const pair = JSON.stringify([source.port, target.port].sort());
            if (drawn.has(pair))
                continue;
            drawn.add(pair);
            const key = routeKey(net.id, target.port);
            const targetSide = (anchors.get(target.port)?.x ?? 0) < 0 ? -1 : 1;
            const approach = target.p.x + 30 * targetSide;
            const points = layout.routes[key] ?? [{ x: trunk.x, y: target.p.y }, { x: approach, y: target.p.y }];
            const branch = ortho([trunk, ...points, {x: approach, y: target.p.y}, target.p]);
            const path = el('path', { d: branch, class: `net${net.uncertain || stale ? ' uncertain' : ''}${(net.width ?? 1) > 1 ? ' bus' : ''}` });
            path.append(el('title', {}, `${net.name}${target.range ? ` [${target.range[1]}:${target.range[0]}]` : ''}${net.uncertain ? ' — uncertain' : ''}`));
            connections.append(path);
            const hit = el('path', { d: branch, class: 'net-hit' });
            connections.append(hit);
            hit.addEventListener('pointerdown', e => { if (e.button !== 0 || stale)
                return; e.stopPropagation(); const p = local(e); let index = 0; if (points.length)
                index = points.reduce((best, q, i) => Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(points[best].x - p.x, points[best].y - p.y) ? i : best, 0); const route = points.map(q => ({ ...q })); if (!route.length)
                route.push(p); drag = { kind: 'route', id: key, start: p, original: { ...route[index] }, pointer: e.pointerId, route, index, previousRoute: layout.routes[key]?.map(q => ({...q})) }; svg.setPointerCapture(e.pointerId); });
            if (layout.routes[key])
                for (const q of points)
                    connections.append(el('circle', { cx: q.x, cy: q.y, r: 3, class: 'waypoint' }));
        }
    }
} }
function renderIssues() { const list = $('issues'); list.replaceChildren(); const q = ($('filter') as HTMLInputElement).value.toLowerCase(), include = ($('hidden') as HTMLInputElement).checked; for (const [i, item] of (design?.issues ?? []).entries()) {
    if (!include && masked(item.interfaceType, item.name.split('.').at(-1)!, masks))
        continue;
    const text = `${item.owner}.${item.name} · ${item.type} · ${item.direction ?? ''}${item.width === undefined ? '' : ` ${item.width}b`} · ${item.status}`;
    if (!text.toLowerCase().includes(q))
        continue;
    const b = document.createElement('button');
    b.textContent = text;
    b.disabled = stale;
    b.addEventListener('click', () => send({ type: 'navigate', revision, issue: i }));
    list.append(b);
} $('issue-count').textContent = String(list.childElementCount); }
function fit() {
    if (!positions.size) return;
    const bounds = world.getBBox();
    const r = svg.getBoundingClientRect();
    view.zoom = Math.max(.05, Math.min(2, (r.width - 80) / Math.max(1, bounds.width), (r.height - 80) / Math.max(1, bounds.height)));
    view.x = (r.width - bounds.width * view.zoom) / 2 - bounds.x * view.zoom;
    view.y = (r.height - bounds.height * view.zoom) / 2 - bounds.y * view.zoom;
    setView(); saveView();
}
svg.addEventListener('pointerdown', e => { if (e.button !== 0 && e.button !== 1)
    return; hideMenu(); drag = { kind: 'pan', id: '', start: screen(e), original: { x: view.x, y: view.y }, pointer: e.pointerId }; svg.setPointerCapture(e.pointerId); });
svg.addEventListener('pointermove', e => { if (!drag || drag.pointer !== e.pointerId)
    return; const p = drag.kind === 'pan' ? screen(e) : local(e), q = { x: drag.original.x + p.x - drag.start.x, y: drag.original.y + p.y - drag.start.y }; if (drag.kind === 'pan') {
    view.x = q.x;
    view.y = q.y;
    setView();
}
else if (drag.kind === 'node') {
    positions.set(drag.id, q);
    nodeEls.get(drag.id)?.setAttribute('transform', `translate(${q.x} ${q.y})`);
}
else {
    drag.route![drag.index!] = q;
    layout.routes[drag.id] = drag.route!;
} if (drag.kind !== 'pan' && !frame)
    frame = requestAnimationFrame(() => { frame = 0; drawConnections(); }); });
function end(e: PointerEvent, cancel = false) { if (!drag || drag.pointer !== e.pointerId)
    return; const d = drag; drag = undefined; if (d.kind === 'node') {
    if (cancel) {
        positions.set(d.id, d.original);
        render();
    }
    else {
        const p = positions.get(d.id)!;
        if (p.x !== d.original.x || p.y !== d.original.y)
            send({ type: 'move', revision, node: d.id, point: p });
    }
}
else if (d.kind === 'route') {
    const p = d.route![d.index!];
    if (!cancel && (p.x !== d.original.x || p.y !== d.original.y)) send({ type: 'route', revision, key: d.id, points: d.route! });
    else {
        if (d.previousRoute) layout.routes[d.id] = d.previousRoute;
        else delete layout.routes[d.id];
        drawConnections();
    }
}
else
    saveView(); }
svg.addEventListener('pointerup', e => end(e));
svg.addEventListener('pointercancel', e => end(e, true));
svg.addEventListener('wheel', e => { e.preventDefault(); const p = local(e), s = screen(e); view.zoom = Math.max(.05, Math.min(8, view.zoom * Math.exp(-e.deltaY * .001))); view.x = s.x - p.x * view.zoom; view.y = s.y - p.y * view.zoom; setView(); saveView(); }, { passive: false });
function hideMenu() { $('context').hidden = true; }
document.addEventListener('pointerdown', e => { if (!(e.target as HTMLElement).closest('#context'))
    hideMenu(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape')
    hideMenu(); });
$('fit').addEventListener('click', fit);
$('save').addEventListener('click', () => send({ type: 'save' }));
$('reset').addEventListener('click', () => send({ type: 'reset' }));
$('refresh').addEventListener('click', () => send({ type: 'refresh' }));
$('modules').addEventListener('change', () => send({ type: 'select', module: ($('modules') as HTMLSelectElement).value }));
$('filter').addEventListener('input', renderIssues);
$('hidden').addEventListener('change', renderIssues);
$('toggle-issues').addEventListener('click', () => { const panel = $('issue-panel'); panel.hidden = !panel.hidden; $('toggle-issues').setAttribute('aria-expanded', String(!panel.hidden)); });
function dirty(value: boolean) { $('dirty').textContent = value ? '● Unsaved layout' : ''; ($('save') as HTMLButtonElement).disabled = !value; }
window.addEventListener('message', e => { const m = e.data as ToView; if (m.type === 'design') {
    if (m.revision < revision)
        return;
    drag = undefined;
    revision = m.revision;
    const switched = design?.module !== m.design.module;
    if (switched) positions.clear();
    design = m.design;
    layout = m.layout;
    masks = m.masks;
    stale = m.stale; hideMenu();
    const s = $('modules') as HTMLSelectElement;
    s.replaceChildren(...m.modules.map(n => { const o = document.createElement('option'); o.textContent = n; o.value = n; return o; }));
    s.value = design.module;
    $('status').textContent = stale ? 'STALE — source analysis incomplete' : `${design.nodes.length} blocks · ${design.nets.length} signals · ${design.diagnostics.length} diagnostics`;
    dirty(m.dirty);
    render();
    if (initial && design.nodes.length) {
        initial = false;
        if (m.viewport) {
            view = m.viewport;
            setView();
        }
        else
            fit();
    } else if (switched && !stale) fit();
}
else if (m.type === 'layout') {
    if (m.revision !== revision || m.module !== design?.module) return;
    drag = undefined;
    layout = m.layout;
    dirty(m.dirty);
    if (m.reset)
        positions.clear();
    render();
}
else if (m.type === 'fit')
    fit();
else if (m.type === 'status')
    $('status').textContent = m.message; });
send({ type: 'ready' });
