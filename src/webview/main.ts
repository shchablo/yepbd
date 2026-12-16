import type { Design, Layout, Node, Point, Port, ToHost, ToView, Viewport } from '../model';
import { emptyLayout, groupKey, routeKey } from '../layout.js';
import { hiddenPorts, instanceEntries, isMasked, maskKey, signalEntries } from '../display.js';
import type { ListEntry } from '../display.js';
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
let design: Design | undefined, layout: Layout = emptyLayout(), revision = 0, view: Viewport = { x: 30, y: 30, zoom: 1 }, selected = '', stale = false, initial = true;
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
function label(p: Port) { return `${p.direction === 'inout' ? '↔ ' : ''}${p.name}${p.width && p.width > 1 ? ` [${p.width}]` : ''}${p.status === 'constant' ? ` = ${p.constant}` : p.status === 'open' ? ' ○' : p.referenceOnly ? ' · ref' : p.status === 'unknown' ? (p.constant ? ` = ${p.constant} ?` : ' ?') : ''}`; }
interface Row {
    label: string;
    ports: Port[];
    side: 'left' | 'right';
    key?: string;
    closed?: boolean;
}
let signals: ListEntry[] = [], instances: ListEntry[] = [], hidden = new Set<string>();
const visibleNodes = (d: Design) => d.nodes.filter(n => (n.kind !== 'instance' || !isMasked(layout, maskKey('instance', n.id))) && (n.kind !== 'top' || n.ports.length > 0 || d.nodes.length === 1));
function rows(n: Node): Row[] { const out: Row[] = [], groups = new Map<string, Port[]>(); for (const p of n.ports) {
    if (hidden.has(p.id))
        continue;
    if (p.group) {
        const a = groups.get(p.group) ?? [];
        a.push(p);
        groups.set(p.group, a);
    }
    else
        out.push({ label: label(p), ports: [p], side: n.kind === 'pl' && p.reference && p.status === 'unknown' ? 'left' : n.kind === 'top' || p.referenceOnly && !p.group || p.direction === 'output' ? 'right' : 'left' });
} for (const [g, ports] of groups) {
    const key = groupKey(n.id, g), closed = layout.collapsed[key] ?? false;
    out.push({ label: `${closed ? '▸' : '▾'} ${g} (${ports[0].interfaceType})`, ports: closed ? ports : [], side: n.kind === 'top' || ports.every(p => p.direction === 'output') ? 'right' : 'left', key, closed });
    if (!closed)
        for (const p of ports)
            out.push({ label: label(p), ports: [p], side: n.kind === 'pl' && p.reference && p.status === 'unknown' ? 'left' : n.kind === 'top' || p.referenceOnly && !p.group || p.direction === 'output' ? 'right' : 'left' });
} return out; }
function render() {
    if (!design)
        return;
    signals = signalEntries(design);
    instances = instanceEntries(design);
    hidden = hiddenPorts(signals, layout);
    world.replaceChildren();
    connections = el('g');
    blocks = el('g');
    world.append(connections, blocks);
    anchors.clear();
    nodeEls.clear();
    sizes.clear();
    const shown = visibleNodes(design);
    const currentIds = new Set(design.nodes.map(n => n.id));
    svg.classList.toggle('stale', stale);
    ($('save') as HTMLButtonElement).disabled = !$('dirty').textContent;
    ($('reset') as HTMLButtonElement).disabled = stale || !design.nodes.length;
    // Reserve existing positions first, then append new blocks in a simple grid.
    for (const n of design.nodes) if (layout.positions[n.id]) positions.set(n.id, {...layout.positions[n.id]});
    for (const k of positions.keys())
        if (!currentIds.has(k))
            positions.delete(k);
    const geometry = shown.map(n => {
        const rs = rows(n), left = rs.filter(r => r.side === 'left'), right = rs.filter(r => r.side === 'right');
        const w = Math.min(800, Math.max(230, 20 + Math.max(0, ...left.map(r => r.label.length)) * 7 + Math.max(0, ...right.map(r => r.label.length)) * 7, n.name.length * 8 + 32, (n.type.length + (n.interfaceInstance ? 12 : n.unresolved ? 13 : 0)) * 7 + 24)), h = 64 + Math.max(left.length, right.length, 1) * 24;
        sizes.set(n.id, { w, h });
        return {n, left, right, w, h};
    });
    const cellW = geometry.reduce((max,g)=>Math.max(max,g.w),230)+(design.nets.some(n=>n.kind==='reference') ? 180 : 100);
    const cellH = geometry.reduce((max,g)=>Math.max(max,g.h),120)+60;
    const bottom = positions.size ? [...positions].reduce((max,[k,p])=>Math.max(max,p.y+(sizes.get(k)?.h ?? 120)),0)+60 : 0;
    let next = 0, rootRow = 0, otherRow = 0;
    const roots = new Set(design.nets.filter(n=>n.kind === 'reference').map(n=>n.endpoints[0]?.node));
    const referenceLayout = positions.size === 0 && roots.size > 0 && shown.some(n=>n.unresolved);
    for (const {n,left,right,w,h} of geometry) {
        let p = positions.get(n.id);
        if (!p) {
            p = referenceLayout ? roots.has(n.id) ? {x: 0, y: rootRow++ * cellH} : {x: cellW, y: otherRow++ * cellH} : {x: (next % 4) * cellW, y: bottom + Math.floor(next / 4) * cellH};
            next++;
        }
        positions.set(n.id, {...p});
        const g = el('g', { 'class': `node ${n.kind}${n.unresolved ? ' unresolved' : ''}${selected === n.id ? ' selected' : ''}`, transform: `translate(${p.x} ${p.y})`, 'data-node': n.id });
        nodeEls.set(n.id, g);
        g.append(el('rect', { width: w, height: h, rx: 4 }), el('text', { x: 12, y: 22, 'class': 'node-name' }, n.name), el('text', { x: 12, y: 42, 'class': 'node-type' }, n.type + (n.interfaceInstance ? ' · interface' : n.unresolved ? ' · unresolved' : '')));
        for (const side of ['left', 'right'] as const) {
            const list = side === 'left' ? left : right;
            for (const [j, r] of list.entries()) {
                const x = side === 'left' ? 0 : w, y = 62 + j * 24;
                const line = el('line', { x1: x, x2: x + (side === 'left' ? -10 : 10), y1: y, y2: y, 'class': 'port-line' });
                const text = el('text', { x: x + (side === 'left' ? 12 : -12), y: y + 4, 'text-anchor': side === 'left' ? 'start' : 'end', 'class': r.key ? 'group-label' : 'port-label' }, r.label);
                text.append(el('title', {}, r.label + (r.ports.length === 1 && r.ports[0].reference ? ` — source: ${r.ports[0].reference}` : '')));
                g.append(line, text);
                const portMenu = (e: MouseEvent) => {
                    const ids = new Set(r.ports.map(p => p.id));
                    const entries = signals.filter(item => item.ports.some(p => ids.has(p)));
                    if (entries.length) { e.stopPropagation(); showMenu(e, entries.map(item => maskAction(item, entries.length > 1))); }
                };
                text.addEventListener('contextmenu', portMenu);
                line.addEventListener('contextmenu', portMenu);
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
        g.addEventListener('contextmenu', e => {
            e.preventDefault(); e.stopPropagation();
            const item = instances.find(i => i.node === n.id);
            if (item) showEntryMenu(e, item);
        });
    }
    drawConnections();
    setView();
    renderList();
    updateStatus();
}
function anchor(node: string, port: string): Point | undefined { const p = positions.get(node), a = anchors.get(port); return p && a ? { x: p.x + a.x, y: p.y + a.y } : undefined; }
function ortho(points: Point[]): string { if (!points.length)
    return ''; let d = `M ${points[0].x} ${points[0].y}`; for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    d += ` H ${b.x} V ${b.y}`;
} return d; }
function drawConnections() { if (!design)
    return; connections.replaceChildren(); let referenceIndex = 0; for (const net of design.nets) {
    if (isMasked(layout, maskKey('net', net.id))) continue;
    const lane = net.kind === 'reference' ? 25 + (referenceIndex++ % 10) * 12 : 35;
    const visible = net.endpoints.flatMap(e => { const p = anchor(e.node, e.port); return p ? [{ ...e, p }] : []; });
    if (visible.length < 2)
        continue;
    // A reference has no electrical driver; choose its first visible endpoint only for routing.
    const drivers = net.kind === 'reference' ? visible.slice(0, 1) : visible.filter(e => e.role === 'driver' || e.role === 'both');
    const overlap = (a: typeof visible[number], b: typeof visible[number]) => !a.range || !b.range || a.range[0] <= b.range[1] && b.range[0] <= a.range[1];
    const drawn = new Set<string>();
    for (const source of drivers) {
        const others = visible.filter(e => e.port !== source.port && overlap(source, e));
        if (!others.length)
            continue;
        const sourceSide = (anchors.get(source.port)?.x ?? 0) < 0 ? -1 : 1;
        const trunk = { x: source.p.x + lane * sourceSide, y: source.p.y };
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
            path.append(el('title', {}, `${net.name}${target.range ? ` [${target.range[1]}:${target.range[0]}]` : ''}${net.kind === 'reference' ? ' — source reference only; electrical connectivity unverified' : net.uncertain ? ' — uncertain' : ''}`));
            connections.append(path);
            const hit = el('path', { d: branch, class: 'net-hit' });
            hit.append(path.querySelector('title')!.cloneNode(true));
            connections.append(hit);
            hit.addEventListener('contextmenu', e => { const item = signals.find(i => i.key === maskKey('net', net.id)); if (item) showEntryMenu(e, item); });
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
function renderList() {
    const list = $('items'); list.replaceChildren();
    const q = ($('filter') as HTMLInputElement).value.toLowerCase(), filter = ($('mask-filter') as HTMLSelectElement).value;
    const source = ($('list-kind') as HTMLSelectElement).value === 'instances' ? instances : signals;
    const groups = new Map<string, ListEntry[]>();
    let count = 0;
    for (const item of source) {
        const masked = isMasked(layout, item.key);
        if (filter === 'visible' && masked || filter === 'masked' && !masked) continue;
        if (!`${item.group} ${item.name} ${item.detail}`.toLowerCase().includes(q)) continue;
        const group = groups.get(item.group) ?? []; group.push(item); groups.set(item.group, group); count++;
    }
    const fragment = document.createDocumentFragment();
    for (const [group, entries] of [...groups].sort(([a],[b]) => a.localeCompare(b))) {
        if (source === signals) {
            const h = document.createElement('div'); h.className = 'list-group'; h.textContent = group || 'Signals'; fragment.append(h);
        }
        for (const item of entries.sort((a,b) => a.name.localeCompare(b.name))) {
            const row = document.createElement('button'); row.type = 'button'; row.className = `list-row${isMasked(layout, item.key) ? ' masked' : ''}`; row.dataset.key = item.key;
            const name = document.createElement('span'); name.className = 'name'; name.textContent = item.name;
            const detail = document.createElement('span'); detail.className = 'detail'; detail.textContent = item.detail;
            const state = document.createElement('span'); state.className = 'mask-state'; state.textContent = isMasked(layout, item.key) ? 'Masked' : '';
            row.append(name, detail, state); row.title = 'Right-click for actions';
            row.addEventListener('contextmenu', e => showEntryMenu(e, item));
            row.addEventListener('keydown', e => { if (e.key === 'ContextMenu' || e.shiftKey && e.key === 'F10') { e.preventDefault(); const r = row.getBoundingClientRect(); showEntryMenu(new MouseEvent('contextmenu', {clientX: r.left, clientY: r.bottom, cancelable: true}), item); } });
            row.addEventListener('click', () => { if (item.node) { selected = item.node; for (const [id, elem] of nodeEls) elem.classList.toggle('selected', id === selected); } });
            row.addEventListener('dblclick', () => navigate(item));
            fragment.append(row);
        }
    }
    if (!count) { const empty = document.createElement('div'); empty.className = 'empty-list'; empty.textContent = 'No matching items'; fragment.append(empty); }
    list.append(fragment);
    $('list-count').textContent = `${count} / ${source.length}`;
}
function updateStatus() {
    if (!design) return;
    $('status').textContent = stale ? 'STALE — source analysis incomplete' : `${visibleNodes(design).length} blocks · ${signals.length} signals · ${signals.filter(e=>isMasked(layout,e.key)).length} masked signals · ${instances.filter(e=>isMasked(layout,e.key)).length} masked instances · ${design.diagnostics.length} diagnostics`;
}
function navigate(item: ListEntry) {
    if (!stale && item.location) send(item.node ? {type: 'navigate', revision, node: item.node} : {type: 'navigate', revision, signal: item.key});
}
interface MenuAction { label: string; run: () => void; }
function maskAction(item: ListEntry, named = false): MenuAction {
    const masked = isMasked(layout, item.key);
    return {label: `${masked ? 'Unmask' : 'Mask'}${named ? ` ${item.name}` : ''}`, run: () => send({type: 'mask', revision, key: item.key, masked: !masked})};
}
function showEntryMenu(e: MouseEvent, item: ListEntry) {
    const actions = [maskAction(item)];
    if (item.location) actions.unshift({label: item.node ? 'Go to Instance' : 'Go to Source', run: () => navigate(item)});
    showMenu(e, actions);
}
function showMenu(e: MouseEvent, actions: MenuAction[]) {
    e.preventDefault(); e.stopPropagation(); hideMenu();
    if (stale) return;
    const menu = $('context'); menu.replaceChildren();
    for (const action of actions) { const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role','menuitem'); b.textContent = action.label; b.addEventListener('click', () => { hideMenu(); action.run(); }); menu.append(b); }
    menu.hidden = false;
    menu.style.left = `${Math.max(0, Math.min(e.clientX, window.innerWidth - menu.offsetWidth))}px`;
    menu.style.top = `${Math.max(0, Math.min(e.clientY, window.innerHeight - menu.offsetHeight))}px`;
    menu.querySelector('button')?.focus();
}
function fit() {
    if (!nodeEls.size) return;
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
$('filter').addEventListener('input', renderList);
$('list-kind').addEventListener('change', renderList);
$('mask-filter').addEventListener('change', renderList);
$('toggle-list').addEventListener('click', () => { const panel = $('list-panel'); panel.hidden = !panel.hidden; $('toggle-list').setAttribute('aria-expanded', String(!panel.hidden)); });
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
    stale = m.stale; hideMenu();
    const s = $('modules') as HTMLSelectElement;
    s.replaceChildren(...m.modules.map(n => { const o = document.createElement('option'); o.textContent = n; o.value = n; return o; }));
    s.value = design.module;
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
    hideMenu();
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
