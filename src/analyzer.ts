import { Design, Diagnostic, Direction, Endpoint, Issue, Location, Net, Node, Parameter, Port, Source } from './model';
import { group, integer, lex, loc, split, Token } from './lexer';
interface Decl {
    name: string;
    direction: Direction;
    range?: Token[];
    interfaceType?: string;
    modport?: string;
    location: Location;
}
interface Binding {
    name?: string;
    expression: Token[];
    wildcard?: boolean;
    location: Location;
}
interface Instance {
    name: string;
    type: string;
    bindings: Binding[];
    overrides: Binding[];
    dimensions?: Token[][];
    location: Location;
}
interface Definition {
    name: string;
    kind: 'module' | 'interface';
    source: Source;
    location: Location;
    ports: Decl[];
    signals: Decl[];
    params: Map<string, Token[]>;
    localparams: Set<string>;
    instances: Instance[];
    modports: Map<string, Map<string, Direction>>;
    logic: Token[][];
    uncertain: boolean;
}
export interface Project {
    definitions: Map<string, Definition[]>;
    diagnostics: Diagnostic[];
    reliable: boolean;
    unreliableSources: Set<string>;
}
const directions = new Set(['input', 'output', 'inout']);
const types = new Set(['wire', 'logic', 'reg', 'bit', 'signed', 'unsigned', 'var', 'tri']);
const keywords = new Set(['begin', 'end', 'if', 'else', 'case', 'endcase', 'default', 'posedge', 'negedge', 'or', 'always', 'always_ff', 'always_comb', 'always_latch', 'initial', 'assign', 'unique', 'priority']);
const id = (t: Token | undefined) => t?.kind === 'id';
const txt = (ts: Token[]) => ts.map(t => t.text).join(' ');
const stable = (...parts: string[]) => JSON.stringify(parts);
function diag(ds: Diagnostic[], location: Location, message: string, severity: Diagnostic['severity'] = 'warning') { ds.push({ location, message, severity }); }
function declarations(ts: Token[], source: Source, diagnostics: Diagnostic[], inherited?: Decl): Decl[] {
    const result: Decl[] = [];
    let previous = inherited;
    for (const part of split(ts)) {
        if (!part.length)
            continue;
        const p = split(part, '=')[0];
        let i = 0;
        const explicitDirection = directions.has(p[0]?.text);
        let direction: Direction = previous?.direction ?? 'unknown';
        let range = previous?.range;
        let interfaceType = previous?.interfaceType, modport = previous?.modport;
        if (directions.has(p[i]?.text)) {
            direction = p[i++].text as Direction;
            range = undefined;
            interfaceType = modport = undefined;
        }
        if (types.has(p[i]?.text)) {
            range = undefined;
            interfaceType = modport = undefined;
            while (types.has(p[i]?.text))
                i++;
        }
        if (p[i]?.text === '[') {
            const g = group(p, i);
            range = g.inner;
            i = g.next;
        }
        if (explicitDirection && id(p[i]) && id(p[i + 1])) {
            diag(diagnostics, loc(source, part[0]), `Unsupported typed declaration: ${txt(part)}`);
            continue;
        }
        if (id(p[i]) && id(p[i + 1]) && p.length === i + 2) {
            interfaceType = p[i++].text;
            modport = undefined;
            direction = 'unknown';
            range = undefined;
        }
        else if (id(p[i]) && p[i + 1]?.text === '.' && id(p[i + 2])) {
            interfaceType = p[i].text;
            modport = p[i + 2].text;
            i += 3;
            direction = 'unknown';
            range = undefined;
        }
        const name = p[i];
        if (!id(name) || i !== p.length - 1) {
            diag(diagnostics, loc(source, part[0]), `Unsupported declaration: ${txt(part)}`);
            continue;
        }
        const d: Decl = { name: name.text, direction, range, interfaceType, modport, location: loc(source, name) };
        result.push(d);
        previous = d;
    }
    return result;
}
function parameters(ts: Token[], into: Map<string, Token[]>, source: Source, ds: Diagnostic[], locals: Set<string>) {
    let local = false;
    for (const p of split(ts)) {
    if (p[0]?.text === 'localparam') local = true;
    else if (p[0]?.text === 'parameter') local = false;
    const eq = split(p, '=');
    if (eq.length !== 2 || !id(eq[0].at(-1))) {
        if (p.length)
            diag(ds, loc(source, p[0]), 'Unsupported parameter declaration');
        continue;
    }
    const name = eq[0].at(-1)!.text;
    if (into.has(name) || !eq[1].length || eq[0].some(t => ['type', '[', ']', 'signed', 'unsigned'].includes(t.text))) {
        diag(ds, loc(source, p[0]), `Unsupported or duplicate parameter ${name}`);
        continue;
    }
    into.set(name, eq[1]);
    if (local) locals.add(name);
} }
function bindings(ts: Token[], source: Source): Binding[] { if (!ts.length)
    return []; return split(ts).map((p, i) => { const location = loc(source, p[0] ?? ts[0]); if (p[0]?.text === '.' && p[1]?.text === '*' && p.length === 2)
    return { wildcard: true, expression: [], location }; if (p[0]?.text === '.' && id(p[1])) {
    if (p.length === 2)
        return { name: p[1].text, expression: [p[1]], location };
    const g = group(p, 2);
    if (g.next !== p.length)
        throw Error('Invalid named binding');
    return { name: p[1].text, expression: g.inner, location };
} return { expression: p, location }; }); }
function parseInstances(ts: Token[], s: Source): Instance[] | undefined {
    if (!id(ts[0])) return;
    let i=1,overrides:Binding[]=[];
    if(ts[i]?.text==='#'){const g=group(ts,i+1);overrides=bindings(g.inner,s);i=g.next;}
    const result:Instance[]=[];
    while(i<ts.length){const name=ts[i++];if(!id(name))return;const dimensions:Token[][]=[];while(ts[i]?.text==='['){const g=group(ts,i);dimensions.push(g.inner);i=g.next;}if(ts[i]?.text!=='(')return;const g=group(ts,i);const start=result.length?name.start:ts[0].start;result.push({type:ts[0].text,name:name.text,overrides,dimensions:dimensions.length?dimensions:undefined,bindings:bindings(g.inner,s),location:{uri:s.uri,start,end:ts[g.next-1].end}});i=g.next;if(i===ts.length)return result;if(ts[i++]?.text!==',')return;}
    return;
}
function statementEnd(ts: Token[], start: number): number { for (let i = start; i < ts.length; i++) {
    if (['(', '[', '{'].includes(ts[i].text)) {
        i = group(ts, i).next - 1;
        continue;
    }
    if (ts[i].text === ';')
        return i;
} throw Error('Missing semicolon'); }
// Parse the supported statement shapes without treating a control-flow branch as a net.
function logicEnd(ts: Token[], start: number, depth = 0): number {
    if (depth > 100) throw Error('Procedural nesting limit');
    if (ts[start]?.text === 'begin') {
        let i = start + 1;
        while (i < ts.length && ts[i].text !== 'end') i = logicEnd(ts, i, depth + 1);
        if (ts[i]?.text !== 'end') throw Error('Missing end');
        return i + 1;
    }
    if (ts[start]?.text === 'if') {
        const g = group(ts, start + 1);
        const next = logicEnd(ts, g.next, depth + 1);
        return ts[next]?.text === 'else' ? logicEnd(ts, next + 1, depth + 1) : next;
    }
    if (['case','casez','casex','for','foreach','while','repeat','forever','fork','do','wait'].includes(ts[start]?.text))
        throw Error(`Unsupported procedural control ${ts[start].text}; statement boundary unknown`);
    return statementEnd(ts, start) + 1;
}
function proceduralEnd(ts: Token[], start: number): number {
    let i = start + 1;
    if (ts[i]?.text === '@') i = ts[i+1]?.text === '*' ? i + 2 : group(ts, i + 1).next;
    return logicEnd(ts, i);
}
export function parseProject(sources: Source[], macros: Record<string, string> = {}): Project {
    const diagnostics: Diagnostic[] = [], definitions = new Map<string, Definition[]>();
    const directives = new Set(['define','undef','undefineall','include','ifdef','ifndef','elsif','else','endif','timescale','default_nettype','resetall','line','pragma','celldefine','endcelldefine','begin_keywords','end_keywords','unconnected_drive','nounconnected_drive']);
    const unreliableSources = new Set<string>();
    let reliable = true;
    for (const source of sources) {
        const l = lex(source);
        diagnostics.push(...l.diagnostics);
        if (l.diagnostics.length) {
            reliable = false;
            unreliableSources.add(source.uri);
        }
        const ts: Token[] = [];
        let macroUnsafe = false;
        for (let ti=0;ti<l.tokens.length;ti++) {
            const t=l.tokens[ti];
            if(t.kind==='macro'&&t.text==='`timescale'){
                const end=source.text.slice(t.end).search(/[\r\n]/),lineEnd=end<0?source.text.length:t.end+end;
                const rest=source.text.slice(t.end,lineEnd).replace(/\/\/.*$/,'').trim();
                if(/^\d+\s*(?:s|ms|us|ns|ps|fs)\s*\/\s*\d+\s*(?:s|ms|us|ns|ps|fs)$/.test(rest)){
                    while(ti+1<l.tokens.length&&l.tokens[ti+1].start<lineEnd)ti++;
                    continue;
                }
            }
            if (t.kind === 'macro') {
                const value = Object.hasOwn(macros, t.text.slice(1)) ? macros[t.text.slice(1)] : undefined;
                if (!directives.has(t.text.slice(1)) && value !== undefined && /^\d+$/.test(value)) {
                    ts.push({ ...t, text: value, kind: 'number' });
                }
                else {
                    diag(diagnostics, loc(source, t), `Unsupported preprocessor directive or macro ${t.text}; source excluded`);
                    macroUnsafe = true;
                }
            }
            else
                ts.push(t);
        }
        if (macroUnsafe) {
            reliable = false;
            unreliableSources.add(source.uri);
            continue;
        }
        for (let i = 0; i < ts.length; i++) {
            const start = ts[i];
            if (start.text !== 'module' && start.text !== 'interface')
                continue;
            const kind = start.text;
            const name = ts[++i];
            if (!id(name)) {
                diag(diagnostics, loc(source, start), 'Missing definition name', 'error');
                reliable = false;
                unreliableSources.add(source.uri);
                continue;
            }
            const endWord = kind === 'module' ? 'endmodule' : 'endinterface';
            let end = i + 1;
            while (end < ts.length && ts[end].text !== endWord)
                end++;
            if (end === ts.length) {
                diag(diagnostics, loc(source, name), `Missing ${endWord}`, 'error');
                reliable = false;
                unreliableSources.add(source.uri);
                break;
            }
            const body = ts.slice(i + 1, end);
            i = end;
            const d: Definition = { name: name.text, kind, source, location: loc(source, name), ports: [], signals: [], params: new Map(), localparams: new Set(), instances: [], modports: new Map(), logic: [], uncertain: false };
            try {
                let j = 0;
                if (body[j]?.text === '#') {
                    const g = group(body, j + 1);
                    const before = diagnostics.length;
                    parameters(g.inner, d.params, source, diagnostics, d.localparams);
                    if (diagnostics.length !== before) d.uncertain = true;
                    j = g.next;
                }
                if (body[j]?.text === '(') {
                    const g = group(body, j);
                    const before = diagnostics.length;
                    d.ports = declarations(g.inner, source, diagnostics);
                    if (diagnostics.length !== before)
                        d.uncertain = true;
                    j = g.next;
                }
                if (body[j++]?.text !== ';')
                    throw Error('Missing header semicolon');
                while (j < body.length) {
                    const t = body[j];
                    if (t.text === ';') {
                        j++;
                        continue;
                    }
                    const explicitBlocks: Record<string,string> = {generate:'endgenerate',function:'endfunction',task:'endtask',class:'endclass'};
                    if (Object.hasOwn(explicitBlocks,t.text)) {
                        // Known scope boundary: skip unsupported contents, never treat nested statements as module instances.
                        let depth=1,k=j+1;for(;k<body.length&&depth;k++){if(body[k].text===t.text)depth++;else if(body[k].text===explicitBlocks[t.text])depth--;}
                        if(depth)throw Error(`Missing ${explicitBlocks[t.text]}`);
                        diag(diagnostics,loc(source,t),`Unsupported structural construct ${t.text}; block skipped`);d.uncertain=true;j=k;
                        if(body[j]?.text===':'&&id(body[j+1]))j+=2;
                        continue;
                    }
                    if (['typedef','genvar'].includes(t.text)) {
                        diag(diagnostics,loc(source,t),`Unsupported structural declaration ${t.text}; declaration skipped`);d.uncertain=true;j=statementEnd(body,j)+1;continue;
                    }
                    if (['for','if','case','package'].includes(t.text)) {
                        diag(diagnostics, loc(source, t), `Unsupported structural construct ${t.text}; remainder of definition not analyzed`);
                        d.uncertain = true;
                        break;
                    }
                    if (['always', 'always_ff', 'always_comb', 'always_latch', 'initial'].includes(t.text)) {
                        const next = proceduralEnd(body, j);
                        d.logic.push(body.slice(j, next));
                        j = next;
                        continue;
                    }
                    const stop = statementEnd(body, j), part = body.slice(j, stop);
                    j = stop + 1;
                    if (!part.length)
                        continue;
                    if (t.text === 'import') {
                        // A package import is a complete module item, not a scope boundary.
                        // Never guess imported declarations or evaluate package constants.
                        const items = split(part.slice(1));
                        if (!items.length || items.some(x => x.length !== 3 || !id(x[0]) ||
                            x[1].text !== '::' || !(id(x[2]) || x[2].text === '*'))) {
                            diag(diagnostics, loc(source, t), 'Unsupported package import syntax');
                            d.uncertain = true;
                        } else {
                            diag(diagnostics, loc(source, t), 'Package import preserved; imported declarations are not resolved', 'info');
                        }
                    }
                    else if (t.text === 'parameter' || t.text === 'localparam') {
                        const before = diagnostics.length;
                        parameters(part, d.params, source, diagnostics, d.localparams);
                        if (diagnostics.length !== before) d.uncertain = true;
                    }
                    else if (types.has(t.text)) {
                        const before = diagnostics.length;
                        d.signals.push(...declarations(part, source, diagnostics));
                        if (diagnostics.length !== before)
                            d.uncertain = true;
                        if (part.some(x => x.text === '=')) {
                            diag(diagnostics, loc(source, t), 'Declaration initialization is not analyzed');
                            d.uncertain = true;
                        }
                    }
                    else if (t.text === 'assign')
                        d.logic.push(part);
                    else if (t.text === 'modport' && kind === 'interface') {
                        if (!id(part[1]))
                            throw Error('Invalid modport');
                        const g = group(part, 2);
                        if (g.next !== part.length)
                            throw Error('Multiple modport declarations unsupported');
                        const before = diagnostics.length, members = declarations(g.inner, source, diagnostics);
                        if (diagnostics.length !== before || members.some(p => p.direction === 'unknown') || new Set(members.map(p=>p.name)).size !== members.length) d.uncertain = true;
                        d.modports.set(part[1].text, new Map(members.map(p => [p.name, p.direction])));
                    }
                    else {
                        const inst = parseInstances(part, source);
                        if (inst)
                            d.instances.push(...inst);
                        else {
                            diag(diagnostics, loc(source, t), `Unsupported statement: ${txt(part).slice(0, 100)}`);
                            d.uncertain = true;
                        }
                    }
                }
            }
            catch (e) {
                diag(diagnostics, d.location, `${d.name}: ${e instanceof Error ? e.message : String(e)}`, 'error');
                reliable = false;
                unreliableSources.add(source.uri);
                d.uncertain = true;
            }
            if (d.kind === 'interface') {
                const names = new Set([...d.ports, ...d.signals].map(p => p.name));
                for (const [mp, members] of d.modports) for (const name of members.keys()) if (!names.has(name)) {
                    diag(diagnostics, d.location, `Unknown member ${name} in modport ${mp}`);
                    d.uncertain = true;
                }
            }
            if (d.ports.some(p => p.direction === 'unknown' && !p.interfaceType)) {
                diag(diagnostics, d.location, 'Non-ANSI or untyped port declaration is unsupported');
                d.uncertain = true;
            }
            const entries = definitions.get(d.name) ?? [];
            entries.push(d);
            definitions.set(d.name, entries);
        }
    }
    for (const [name, defs] of definitions)
        if (defs.length > 1)
            for (const d of defs)
                diag(diagnostics, d.location, `Duplicate definition ${name}`, 'error');
    return { definitions, diagnostics, reliable, unreliableSources };
}
export function modulesIn(project: Project, uri: string): string[] { return [...new Set([...project.definitions.values()].flat().filter(d => d.source.uri === uri && d.kind === 'module').map(d => d.name))]; }
function envFor(d: Definition, overrides: Binding[] = [], parent = new Map<string, number>()): Map<string, number> { const env = new Map<string, number>(), names = [...d.params.keys()].filter(k => !d.localparams.has(k)); for (const [k, v] of d.params) {
    const index = names.indexOf(k);
    const o = d.localparams.has(k) ? undefined : overrides.find((b, i) => b.name === k || (!b.name && i === index));
    const value = integer(o?.expression ?? v, o ? parent : env);
    if (value !== undefined)
        env.set(k, value);
} return env; }

function bindText(ts: Token[]): string { return ts.map(t => t.text.startsWith('\\') ? t.text + ' ' : t.text).join('').trimEnd(); }
function nodeParameters(def: Definition | undefined, env: Map<string, number> | undefined, overrides: Binding[] = []): Parameter[] {
    if (!def || !env) return overrides.flatMap((b,i) => b.wildcard ? [] : [{name:b.name ?? `#${i}`, value:bindText(b.expression) || '(empty)'}]);
    const names = [...def.params.keys()].filter(k=>!def.localparams.has(k));
    return [...def.params].map(([name,expr])=>{
        const override = def.localparams.has(name) ? undefined : overrides.find((b,i)=>b.name===name || !b.name && !b.wildcard && i===names.indexOf(name));
        return {name, value:env.has(name)?String(env.get(name)):bindText(override?.expression??expr)||'(empty)', local:def.localparams.has(name)};
    });
}
// Only determine which side is convenient for unknown member references. Never change RTL direction.
function referenceSides(nodes: Node[], nets: Net[]) {
    const ports = new Map(nodes.flatMap(n=>n.ports.map(p=>[p.id,p] as const)));
    for (const net of nets) for (const e of net.endpoints) {
        const p=ports.get(e.port);
        if (!p || p.direction!=='unknown' || !p.referenceOnly) continue;
        const others=net.endpoints.filter(x=>x.port!==e.port).map(x=>ports.get(x.port)?.direction);
        // A member written by another block is placed on its left; otherwise it is placed on the right.
        p.displaySide=others.includes('output')&&!others.includes('input')?'left':'right';
    }
}
function invalidOverrides(d: Definition, overrides: Binding[], parent: Map<string, number>): boolean {
    const names = overrides.flatMap(b => b.name ? [b.name] : []);
    return (names.length > 0 && names.length !== overrides.length) || new Set(names).size !== names.length ||
        overrides.some((b, i) => b.wildcard || integer(b.expression, parent) === undefined || (b.name ? !d.params.has(b.name) || d.localparams.has(b.name) : i >= d.params.size - d.localparams.size));
}
function width(d: Decl, env: Map<string, number>): number | undefined { if (!d.range)
    return 1; const sides = split(d.range, ':'); if (sides.length !== 2)
    return; const a = integer(sides[0], env), b = integer(sides[1], env); if (a === undefined || b === undefined)
    return; const w = Math.abs(a - b) + 1; return Number.isSafeInteger(w) ? w : undefined; }
function bounds(d: Decl, env: Map<string, number>): [
    number,
    number
] | undefined { if (!d.range)
    return [0, 0]; const s = split(d.range, ':'); if (s.length !== 2)
    return; const a = integer(s[0], env), b = integer(s[1], env); return a === undefined || b === undefined ? undefined : [Math.min(a, b), Math.max(a, b)]; }
export function analyze(project: Project, uri: string, module: string): Design {
    const diagnostics = [...project.diagnostics], nodes: Node[] = [], nets = new Map<string, Net>(), issues: Issue[] = [];
    const d = project.definitions.get(module)?.find(x => x.source.uri === uri && x.kind === 'module');
    if (!d)
        return { module, nodes, nets: [], issues, diagnostics, reliable: false };
    const interfaceSignals = new Map<string, {group: string; interfaceType: string}>();
    const env = envFor(d), decls = new Map<string, Decl>(), ranges = new Map<string, [
        number,
        number
    ] | undefined>();
    let incomplete = project.unreliableSources.has(uri) || d.uncertain || (project.definitions.get(module)?.length ?? 0) > 1;
    const unique = (name: string) => { const a = project.definitions.get(name); return a?.length === 1 && !project.unreliableSources.has(a[0].source.uri) ? a[0] : undefined; };
    const addSignal = (name: string, decl: Decl, e: Map<string, number>) => { if (decls.has(name)) {
        diag(diagnostics, decl.location, `Duplicate signal ${name}`);
        incomplete = true;
        return;
    } decls.set(name, decl); ranges.set(name, bounds(decl, e)); const w = width(decl, e); if (w === undefined)
        diag(diagnostics, decl.location, `Unresolved packed width for ${name}`); nets.set(name, { id: stable(module, 'net', name), name, width: w, endpoints: [], uncertain: w === undefined, group: interfaceSignals.get(name)?.group, location: decl.location }); };
    const interfaceMembers = (decl: Decl, e: Map<string, number>, boundEnv?:Map<string,number>): {
        decl: Decl;
        env: Map<string, number>;
    }[] => { const def = unique(decl.interfaceType ?? ''); if (!def || def.kind !== 'interface') {
        diag(diagnostics, decl.location, `Unresolved interface ${decl.interfaceType}`);
        incomplete = true;
        return [];
    } const mod = decl.modport ? def.modports.get(decl.modport) : undefined; if (decl.modport && !mod) {
        diag(diagnostics, decl.location, `Unresolved modport ${decl.modport}`);
        incomplete = true;
        return [];
    } if (def.uncertain) incomplete = true; const ie = boundEnv ?? envFor(def, [], e); return [...def.ports, ...def.signals].filter(p => !mod || mod.has(p.name)).map(p => ({ decl: { ...p, direction: mod?.get(p.name) ?? 'unknown', location: decl.location }, env: ie })); };
    for (const p of [...d.ports, ...d.signals]) {
        if (p.interfaceType) {
            for (const m of interfaceMembers(p, env)) {
                const name = `${p.name}.${m.decl.name}`;
                interfaceSignals.set(name, {group: p.name, interfaceType: p.interfaceType});
                addSignal(name, m.decl, m.env);
            }
        }
        else
            addSignal(p.name, p, env);
    }
    for (const inst of d.instances) {
        const def = unique(inst.type);
        if (def?.kind === 'interface' && !inst.dimensions?.length) {
            const ie = envFor(def, inst.overrides, env);
            if (def.uncertain || invalidOverrides(def, inst.overrides, env)) {
                diag(diagnostics, inst.location, `Uncertain interface definition or parameters ${inst.type}`);
                incomplete = true;
            }
            for (const p of [...def.ports, ...def.signals]) {
                const name = `${inst.name}.${p.name}`;
                interfaceSignals.set(name, {group: inst.name, interfaceType: inst.type});
                addSignal(name, p, ie);
            }
            if (inst.bindings.length) {
                diag(diagnostics, inst.location, 'Interface instance header bindings not analyzed');
                incomplete = true;
            }
        }
    }
    const top: Node = { id: stable(module, 'top'), name: module, type: 'Top level', kind: 'top', parameters: nodeParameters(d,env), ports: [], location: d.location };
    nodes.push(top);
    const makePort = (node: Node, decl: Decl, e: Map<string, number>, name = decl.name, group?: string, interfaceType?: string): Port => { const p: Port = { id: stable(node.id, name), name, direction: decl.direction, width: width(decl, e), group, interfaceType, location: decl.location, status: 'unknown' }; node.ports.push(p); return p; };
    function attach(node: Node, p: Port, name: string, range?: [
        number,
        number
    ]) { const n = nets.get(name); if (!n) {
        p.status = 'unknown';
        diag(diagnostics, p.location, `Unresolved signal ${name}`);
        incomplete = true;
        return;
    } const r = ranges.get(name); if (range && (!r || range[0] < r[0] || range[1] > r[1])) {
        p.status = 'unknown';
        diag(diagnostics, p.location, `Unresolved/out-of-range selection ${name}`);
        n.uncertain = true;
        incomplete = true;
        return;
    } const actual = range ? range[1] - range[0] + 1 : n.width; const role: Endpoint['role'] = p.direction === 'inout' ? 'both' : p.direction === 'unknown' ? 'unknown' : (node.kind === 'top' ? p.direction === 'input' : p.direction === 'output') ? 'driver' : 'consumer'; if (p.width === undefined || actual === undefined || p.width !== actual || role === 'unknown') {
        p.status = 'unknown';
        n.uncertain = true;
        diag(diagnostics, p.location, `Uncertain width or direction for ${name}`);
        incomplete = true;
        return;
    } n.endpoints.push({ node: node.id, port: p.id, role, range }); p.status = 'connected'; }
    for (const p of d.ports) {
        if (p.interfaceType) {
            for (const m of interfaceMembers(p, env)) {
                const name = `${p.name}.${m.decl.name}`;
                attach(top, makePort(top, m.decl, m.env, name, p.name, p.interfaceType), name);
            }
        }
        else
            attach(top, makePort(top, p, env), p.name);
    }
    const read = new Set<string>(), write = new Set<string>();
    const exprPorts: {
        node: Node;
        port: Port;
        expression: Token[];
    }[] = [];
    function reference(ts: Token[]): {
        name: string;
        range?: [
            number,
            number
        ];
    } | undefined { if (!id(ts[0]))
        return; let name = ts[0].text, i = 1; if (ts[i]?.text === '.' && id(ts[i + 1])) {
        name += '.' + ts[i + 1].text;
        i += 2;
    } if (i === ts.length)
        return { name }; if (ts[i]?.text !== '[')
        return; try {
        const g = group(ts, i);
        if (g.next !== ts.length)
            return;
        const sides = split(g.inner, ':');
        if (sides.length > 2)
            return;
        const a = integer(sides[0], env), b = sides.length === 2 ? integer(sides[1], env) : a;
        if (a === undefined || b === undefined)
            return;
        return { name, range: [Math.min(a, b), Math.max(a, b)] };
    }
    catch {
        return;
    } }
    // A reference edge records the literal source binding, not a resolved electrical net.
    // It may point to a module or interface object whose type/member is still unknown.
    const instanceNodes = new Map<string, Node>();
    const referenceNets = new Map<string, Net>();
    const seen = new Set<string>();
    for (const inst of d.instances) {
        if (seen.has(inst.name)) {
            diag(diagnostics, inst.location, `Duplicate instance ${inst.name}`);
            incomplete = true;
            continue;
        }
        seen.add(inst.name);
        const def = unique(inst.type);
        const ie = def ? envFor(def, inst.overrides, env) : undefined;
        const node: Node = { id: stable(module, 'instance', inst.name), name: inst.name+(inst.dimensions?.map(t=>`[${txt(t).replace(/\s+/g,'')}]`).join('')??''), type: inst.type, kind: 'instance', parameters: nodeParameters(def, ie, inst.overrides), ports: [], location: inst.location, unresolved: !def, interfaceInstance: def?.kind === 'interface', definition: def?.kind === 'module' && !project.unreliableSources.has(def.source.uri) && /\.sv$/i.test(def.source.uri) ? def.location : undefined };
        nodes.push(node);
        instanceNodes.set(inst.name, node);
        if (def?.kind==='interface' && ie && !inst.dimensions?.length) {
            for(const member of [...def.ports,...def.signals]) {
                if(member.interfaceType) continue; // Nested interface objects are not scalar members.
                const name=`${inst.name}.${member.name}`, net=nets.get(name);
                if(!net) continue;
                const port=makePort(node,member,ie);
                port.reference=name; port.referenceOnly=true;
                port.status='connected';
                // Passive attachment to the declared member net; does not drive or consume RTL.
                net.endpoints.push({node:node.id,port:port.id,role:'unknown'});
            }
        }
    }
    function objectReference(ts: Token[]): { root: string; path: string; key: string } | undefined {
        if (!id(ts[0]) || !instanceNodes.has(ts[0].text)) return;
        let i = 1;
        while (i < ts.length) {
            if (ts[i].text === '.' && id(ts[i + 1])) { i += 2; continue; }
            if (ts[i].text !== '[') return;
            const g = group(ts, i);
            if (integer(g.inner, env) === undefined) return;
            i = g.next;
        }
        return { root: ts[0].text, path: ts.map(t => t.text.startsWith('\\') ? t.text + ' ' : t.text).join('').trimEnd(), key: JSON.stringify(ts.map(t => t.text)) };
    }
    function linkReference(node: Node, port: Port, ts: Token[]) {
        const ref = objectReference(ts);
        if (!ref || ref.path === ref.root) return;
        const root = instanceNodes.get(ref.root)!;
        if (root === node) return;
        port.reference = ref.path;
        let n = referenceNets.get(ref.key);
        if (!n) {
            const existing = root.ports.find(p=>p.reference===ref.path);
            const anchor: Port = existing ?? { id: stable(root.id, 'reference', ref.key), name: ref.path.slice(ref.root.length).replace(/^\./, ''), direction: 'unknown', status: 'unknown', location: root.location, reference: ref.path, referenceOnly: true };
            if(!existing)root.ports.push(anchor);
            n = { id: stable(module, 'reference', ref.key), name: ref.path, kind: 'reference', group: ref.root, location: port.location, uncertain: true, endpoints: [{node: root.id, port: anchor.id, role: 'unknown'}] };
            referenceNets.set(ref.key, n);
        }
        if (!n.endpoints.some(e => e.port === port.id)) n.endpoints.push({node: node.id, port: port.id, role: 'unknown'});
    }
    const processed = new Set<string>();
    for (const inst of d.instances) {
        if (processed.has(inst.name)) continue;
        processed.add(inst.name);
        const node = instanceNodes.get(inst.name)!;
        const def = unique(inst.type);
        if (def?.kind === 'interface' && !inst.dimensions?.length) continue;
        if (!def || inst.dimensions?.length) {
            diag(diagnostics, inst.location, inst.dimensions?.length ? 'Instance array shown as a declared object; element elaboration is unsupported' : `Unresolved or ambiguous module ${inst.type}`);
            node.parameters = nodeParameters(undefined, undefined, inst.overrides);
            for (const [i, b] of inst.bindings.entries()) {
                if (!b.wildcard) {
                    const object=objectReference(b.expression);
                    if(object&&object.path===object.root){diag(diagnostics,b.location,`Interface/object binding ${b.name??`#${i}`} cannot be expanded without its port definition`);continue;}
                    const port: Port = { id: stable(node.id, b.name ?? `#${i}`), name: b.name ?? `#${i}`, direction: 'unknown', location: b.location, status: b.expression.length ? 'unknown' : 'open' };
                    if (node.ports.some(p => p.id === port.id)) continue;
                    node.ports.push(port);
                    linkReference(node, port, b.expression);
                }
            }
            incomplete = true;
            continue;
        }
        const ie = envFor(def, inst.overrides, env);
        if (def.uncertain) {
            diag(diagnostics, inst.location, `Definition ${def.name} is only partially understood`);
            incomplete = true;
        }
        if (invalidOverrides(def, inst.overrides, env)) {
            diag(diagnostics, inst.location, 'Unsupported parameter override');
            incomplete = true;
        }
        const mixed = inst.bindings.some(b => b.name || b.wildcard) && inst.bindings.some(b => !b.name && !b.wildcard);
        const names = inst.bindings.filter(b => b.name).map(b => b.name);
        if (!names.length && !inst.bindings.some(b => b.wildcard) && inst.bindings.length > def.ports.length) {
            diag(diagnostics, inst.location, 'Too many positional connections');
            incomplete = true;
        }
        if (mixed || new Set(names).size !== names.length || inst.bindings.filter(b => b.wildcard).length > 1) {
            diag(diagnostics, inst.location, 'Ambiguous or mixed port bindings');
            incomplete = true;
            continue;
        }
        for (const b of inst.bindings)
            if (b.name && !def.ports.some(p => p.name === b.name)) {
                diag(diagnostics, b.location, `Unknown port ${b.name}`);
                incomplete = true;
            }
        for (const [i, p] of def.ports.entries()) {
            const b = inst.bindings.find((b, j) => b.name === p.name || (!b.name && !b.wildcard && i === j));
            const wildcard = !b && inst.bindings.some(b => b.wildcard);
            const exp = b?.expression ?? (wildcard ? [{ text: p.name, kind: 'id' as const, start: inst.location.start, end: inst.location.end }] : []);
            const pd = { ...p, location: b?.location ?? inst.location };
            if (p.interfaceType) {
                const r = reference(exp);
                const interfaceInstance = r ? d.instances.find(i => i.name === r.name && !i.dimensions?.length && unique(i.type)?.kind === 'interface') : undefined;
                const interfaceDecl = r ? d.ports.find(q => q.name === r.name && q.interfaceType) : undefined;
                const boundType = interfaceInstance?.type ?? interfaceDecl?.interfaceType;
                const boundDef=interfaceInstance?unique(interfaceInstance.type):undefined;
                const members = interfaceMembers(pd, ie, boundDef&&interfaceInstance?envFor(boundDef,interfaceInstance.overrides,env):undefined);
                for (const m of members) {
                    const mp = makePort(node, m.decl, m.env, `${p.name}.${m.decl.name}`, p.name, p.interfaceType);
                    if (r && !r.range && boundType === p.interfaceType)
                        attach(node, mp, `${r.name}.${m.decl.name}`);
                    else {
                        mp.status = exp.length ? 'unknown' : 'open';
                        if (exp.length) {
                            diag(diagnostics, mp.location, 'Unresolved or mismatched interface binding');
                            incomplete = true;
                        }
                    }
                }
                // Only member signals belong on a block. Never add an aggregate interface port.
                if(!members.length) {
                    diag(diagnostics,pd.location,`Interface port ${p.name} cannot be expanded`);
                    incomplete=true;
                }
                continue;
            }
            const port = makePort(node, pd, ie);
            if (!exp.length) {
                port.status = 'open';
                continue;
            }
            const r = reference(exp);
            if (r) {
                attach(node, port, r.name, r.range);
                if (port.status === 'unknown') linkReference(node, port, exp);
                continue;
            }
            if (objectReference(exp)) {
                linkReference(node, port, exp);
                diag(diagnostics, port.location, 'Object member binding not electrically resolved');
                incomplete = true;
                continue;
            }
            if (exp.length === 1 && exp[0].kind === 'number' && p.direction === 'input') {
                port.status = 'constant';
                port.constant = exp[0].text;
                continue;
            }
            if (p.direction === 'input') {
                exprPorts.push({ node, port, expression: exp });
            }
            else {
                diag(diagnostics, port.location, 'Unsupported output/inout expression');
                incomplete = true;
            }
        }
    }
    // Conservative read/write analysis: accept flat assignments and event controls only.
    function reads(ts: Token[]): Set<string> | undefined { const out = new Set<string>(); let expectOperand = true, depth = 0; const binary = new Set(['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', '&&', '||', '==', '!=', '<', '>', '<=', '>=']); for (let i = 0; i < ts.length; i++) {
        const t = ts[i];
        if (expectOperand) {
            if (['+', '-', '~', '!', '&', '|', '^'].includes(t.text))
                continue;
            if (t.text === '(') {
                depth++;
                continue;
            }
            if (t.kind === 'number' || env.has(t.text)) {
                expectOperand = false;
                continue;
            }
            if (!id(t))
                return;
            let name = t.text;
            if (ts[i + 1]?.text === '.' && id(ts[i + 2])) {
                name += '.' + ts[i + 2].text;
                i += 2;
            }
            if (!decls.has(name))
                return;
            out.add(name);
            expectOperand = false;
        }
        else if (t.text === ')' && depth > 0) {
            depth--;
        }
        else if (binary.has(t.text)) {
            expectOperand = true;
        }
        else
            return;
    } return !expectOperand && depth === 0 ? out : undefined; }
    function eventReads(ts: Token[]): Set<string> | undefined { if (ts.length === 1 && ts[0].text === '*')
        return new Set(); const result = new Set<string>(); let start = 0; for (let i = 0; i <= ts.length; i++) {
        if (i === ts.length || ts[i].text === 'or' || ts[i].text === ',') {
            let part = ts.slice(start, i);
            if (['posedge', 'negedge'].includes(part[0]?.text))
                part = part.slice(1);
            const r = reads(part);
            if (!r)
                return;
            r.forEach(x => result.add(x));
            start = i + 1;
        }
    } return result; }
    for (const logic of d.logic) {
        let t = logic.slice(1);
        const localRead = new Set<string>(), localWrite = new Set<string>();
        let valid = true;
        if (t[0]?.text === '@') {
            if (t[1]?.text === '*')
                t = t.slice(2);
            else
                try {
                    const g = group(t, 1);
                    const r = eventReads(g.inner);
                    if (!r)
                        valid = false;
                    else
                        r.forEach(x => localRead.add(x));
                    t = t.slice(g.next);
                }
                catch {
                    valid = false;
                }
        }
        // Continuous assign is represented without its trailing semicolon.
        if (logic[0].text === 'assign') t = [...t, { ...logic[0], text: ';', kind: 'symbol' }];
        function visit(start: number, depth = 0): number {
            if (depth > 100) throw Error('Procedural nesting limit');
            if (t[start]?.text === 'begin') {
                let i = start + 1;
                while (i < t.length && t[i].text !== 'end') i = visit(i, depth + 1);
                if (t[i]?.text !== 'end') throw Error('Missing end');
                return i + 1;
            }
            if (t[start]?.text === 'if') {
                const g = group(t, start + 1), r = reads(g.inner);
                if (!r) throw Error('Unsupported condition');
                r.forEach(x => localRead.add(x));
                const next = visit(g.next, depth + 1);
                return t[next]?.text === 'else' ? visit(next + 1, depth + 1) : next;
            }
            const end = statementEnd(t, start), stmt = t.slice(start, end);
            if (!stmt.length) return end + 1;
            const eq = stmt.findIndex(x => x.text === '=' || x.text === '<=');
            const lhs = reference(stmt.slice(0, eq)), rhs = reads(stmt.slice(eq + 1));
            if (eq < 1 || !lhs || lhs.range || !decls.has(lhs.name) || !rhs || stmt.some(x => keywords.has(x.text))) throw Error('Unsupported assignment');
            localWrite.add(lhs.name);
            rhs.forEach(x => localRead.add(x));
            return end + 1;
        }
        try { if (visit(0) !== t.length) valid = false; } catch { valid = false; }
        if (valid) {
            localRead.forEach(x => read.add(x));
            localWrite.forEach(x => write.add(x));
        }
        else {
            diag(diagnostics, loc(d.source, logic[0]), 'Unsupported procedural statement; read/write connectivity unknown');
            incomplete = true;
        }
    }
    const validExpr = exprPorts.filter(x => { const r = reads(x.expression); if (!r || x.port.width === undefined) {
        diag(diagnostics, x.port.location, 'Unsupported port expression');
        incomplete = true;
        return false;
    } r.forEach(y => read.add(y)); return true; });
    const objectAssignments = d.logic.flatMap(logic => {
        if (logic[0]?.text !== 'assign') return [];
        const eq = logic.findIndex(t => t.text === '=');
        if (eq < 2) return [];
        const lhs = logic.slice(1, eq), rhs = logic.slice(eq + 1);
        const left = objectReference(lhs), right = objectReference(rhs);
        if (!left && !right) return [];
        return [
            ...(left ? [{tokens: lhs, name: left.path, side: 'output' as const, constant: rhs.length === 1 && rhs[0].kind === 'number' ? rhs[0].text : undefined}] : []),
            ...(right ? [{tokens: rhs, name: right.path, side: 'input' as const, constant: undefined}] : [])
        ];
    });
    if (read.size || write.size || validExpr.length || objectAssignments.length) {
        const pl: Node = { id: stable(module, 'pl'), name: 'PL', type: 'Procedural Logic', kind: 'pl', parameters: [], ports: [], location: d.location };
        nodes.push(pl);
        for (const name of new Set([...read, ...write])) {
            const net = nets.get(name)!;
            if (!net.endpoints.length)
                continue;
            for (const direction of [...(read.has(name) ? ['input'] : []), ...(write.has(name) ? ['output'] : [])] as Direction[]) {
                const p: Port = { id: stable(pl.id, name, direction), name, direction, width: net.width, location: decls.get(name)!.location, status: 'unknown' };
                pl.ports.push(p);
                attach(pl, p, name);
            }
        }
        for (const a of objectAssignments) {
            // Avoid adding a second port for a member already represented electrically.
            if (pl.ports.some(p => p.name === a.name && p.direction === a.side && (p.reference || p.status==='connected'))) continue;
            const existing = pl.ports.find(p => p.name === a.name && p.direction === a.side);
            const port: Port = existing ?? { id: stable(pl.id, 'reference', a.name, a.side), name: a.name, direction: a.side, status: 'unknown', constant: a.constant, location: loc(d.source, a.tokens[0]) };
            if (!existing) pl.ports.push(port);
            linkReference(pl, port, a.tokens);
        }
        for (const x of validExpr) {
            const name = `expression:${x.node.name}:${x.port.name}`, p: Port = { id: stable(pl.id, name), name, direction: 'output', width: x.port.width, location: x.port.location, status: 'connected' };
            pl.ports.push(p);
            x.port.status = 'connected';
            nets.set(name, { id: stable(module, 'expr', x.node.id, x.port.id), name, width: p.width, uncertain: false, endpoints: [{ node: pl.id, port: p.id, role: 'driver' }, { node: x.node.id, port: x.port.id, role: 'consumer' }] });
        }
    }
    for (const node of nodes)
        for (const p of node.ports)
            if (!p.referenceOnly && (p.status === 'open' || p.status === 'unknown'))
                issues.push({ name: p.name, owner: node.name, type: 'port', direction: p.direction, width: p.width, status: p.status === 'open' ? 'Open port' : 'Unknown connectivity', location: p.location, group: p.group, interfaceType: p.interfaceType });
    for (const [name, n] of nets) {
        const decl = decls.get(name);
        if (!decl)
            continue;
        const drivers = n.endpoints.filter(x => x.role === 'driver' || x.role === 'both'), consumers = n.endpoints.filter(x => x.role === 'consumer' || x.role === 'both');
        const status = incomplete || n.uncertain ? 'Unknown connectivity' : !drivers.length && !write.has(name) ? 'Undriven' : !consumers.length && !read.has(name) ? 'Unused' : undefined;
        if (status)
            issues.push({ name, owner: module, type: 'signal', width: n.width, status, location: decl.location, ...interfaceSignals.get(name) });
        else if (n.endpoints.some(e => e.range) && n.width !== undefined) {
            const r = ranges.get(name);
            if (r) {
                for (const [role, es] of [['driver', drivers], ['consumer', consumers]] as const) {
                    if (!es.length || es.some(e => !e.range))
                        continue;
                    let cursor = r[0];
                    for (const e of [...es].sort((a, b) => a.range![0] - b.range![0])) {
                        if (e.range![0] > cursor)
                            break;
                        cursor = Math.max(cursor, e.range![1] + 1);
                    }
                    if (cursor <= r[1])
                        issues.push({ name, owner: module, type: 'signal', width: n.width, status: `Partial ${role} coverage`, location: decl.location, ...interfaceSignals.get(name) });
                }
            }
        }
    }
    if (incomplete) {
        for (const n of nets.values()) n.uncertain = true;
        for (const issue of issues) if (issue.status !== 'Open port') issue.status = 'Unknown connectivity';
    }
    const allNets = [...nets.values(), ...referenceNets.values()];
    referenceSides(nodes, allNets);
    return { module, nodes, nets: allNets, issues, diagnostics, reliable: !project.unreliableSources.has(uri) };
}
