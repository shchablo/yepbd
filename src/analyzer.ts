import { Design, Diagnostic, Direction, Endpoint, Issue, Location, Net, Node, Parameter, Port, Source } from './model';
import { group, integer, lex, loc, split, Token } from './lexer';
import { inferVirtualSides } from './display';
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
    scopeNames?: Map<string,string>;
    location: Location;
}
interface Definition {
    name: string;
    kind: 'module' | 'interface';
    source: Source;
    location: Location;
    span: Location;
    ports: Decl[];
    signals: Decl[];
    params: Map<string, Token[]>;
    localparams: Set<string>;
    instances: Instance[];
    generates: Generate[];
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
    for (const raw of split(ts)) {
        const part=raw.slice(skipAttributes(raw,0));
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
    return []; return split(ts).map((p, i) => { const location = {uri:source.uri,start:(p[0]??ts[0]).start,end:(p.at(-1)??ts[0]).end}; if (p[0]?.text === '.' && p[1]?.text === '*' && p.length === 2)
    return { wildcard: true, expression: [], location }; if (p[0]?.text === '.' && id(p[1])) {
    if (p.length === 2)
        return { name: p[1].text, expression: [p[1]], location };
    const g = group(p, 2);
    if (g.next !== p.length)
        throw Error('Invalid named binding');
    return { name: p[1].text, expression: g.inner, location };
} return { expression: p, location }; }); }
function skipAttributes(ts:Token[],start:number):number{
    let i=start;while(ts[i]?.text==='('&&ts[i+1]?.text==='*'){
        const g=group(ts,i);if(g.inner.at(-1)?.text!=='*')throw Error('Malformed attribute');i=g.next;
    }return i;
}
const nonInstances=new Set(['assert','assume','cover','restrict','expect','bind','property','sequence','checker','return','import','export','typedef','let','alias','defparam','clocking','default','disable','wait','force','release']);
function parseInstances(ts: Token[], s: Source): Instance[] | undefined {
    if (!id(ts[0])||nonInstances.has(ts[0].text)) return;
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
    const kind=ts[start]?.text, next=(i:number)=>logicEnd(ts,i,depth+1);
    if(['unique','unique0','priority'].includes(kind))return next(start+1);
    if(kind==='begin'){
        let i=start+1;if(ts[i]?.text===':'&&id(ts[i+1]))i+=2;
        while(i<ts.length&&ts[i].text!=='end')i=next(i);
        if(ts[i++]?.text!=='end')throw Error('Missing end');
        if(ts[i]?.text===':'&&id(ts[i+1]))i+=2;return i;
    }
    if(kind==='if'){
        const end=next(group(ts,start+1).next);return ts[end]?.text==='else'?next(end+1):end;
    }
    if(['for','foreach','while','repeat','wait'].includes(kind))return next(group(ts,start+1).next);
    if(kind==='forever')return next(start+1);
    if(['case','casez','casex'].includes(kind)){
        let i=group(ts,start+1).next;
        while(i<ts.length&&ts[i].text!=='endcase'){
            if(ts[i].text==='default'){i++;if(ts[i]?.text===':')i++;}
            else {let ternary=0;while(i<ts.length){const t=ts[i].text;if(['(','[','{'].includes(t)){i=group(ts,i).next;continue;}if(t==='?')ternary++;else if(t===':'){if(!ternary)break;ternary--;}if(['endcase',';','end'].includes(t))throw Error('Invalid procedural case label');i++;}if(ts[i++]?.text!==':')throw Error('Missing case label');}
            i=next(i);
        }
        if(ts[i++]?.text!=='endcase')throw Error('Missing endcase');return i;
    }
    if(kind==='fork'){
        let i=start+1;if(ts[i]?.text===':'&&id(ts[i+1]))i+=2;
        while(i<ts.length&&!['join','join_any','join_none'].includes(ts[i].text))i=next(i);
        if(!['join','join_any','join_none'].includes(ts[i++]?.text))throw Error('Missing join');
        if(ts[i]?.text===':'&&id(ts[i+1]))i+=2;return i;
    }
    if(kind==='do'){const i=next(start+1);if(ts[i]?.text!=='while')throw Error('Missing do-while condition');const end=group(ts,i+1).next;if(ts[end]?.text!==';')throw Error('Missing do-while semicolon');return end+1;}
    if(kind==='@'){return next(ts[start+1]?.text==='*'?start+2:group(ts,start+1).next);}
    if(kind==='#'){const end=ts[start+1]?.text==='('?group(ts,start+1).next:start+2;return next(end);}
    if(!kind||['end','endcase','else','join','join_any','join_none'].includes(kind))throw Error('Invalid procedural boundary');
    return statementEnd(ts,start)+1;
}
const assertionWords=new Set(['assert','assume','cover','restrict','expect']);
function assertionEnd(ts:Token[],start:number):number{
    let i=start;if(id(ts[i])&&ts[i+1]?.text===':'&&assertionWords.has(ts[i+2]?.text))i+=2;
    if(!assertionWords.has(ts[i]?.text))return start;
    i++;if(['property','sequence','final'].includes(ts[i]?.text))i++;
    if(ts[i]?.text==='#'&&ts[i+1]?.text==='0')i+=2;
    i=group(ts,i).next;
    if(ts[i]?.text==='else')return logicEnd(ts,i+1);
    i=logicEnd(ts,i);return ts[i]?.text==='else'?logicEnd(ts,i+1):i;
}
function proceduralEnd(ts: Token[], start: number): number {
    let i = start + 1;
    if (ts[i]?.text === '@') i = ts[i+1]?.text === '*' ? i + 2 : group(ts, i + 1).next;
    return logicEnd(ts, i);
}
// Generate syntax is parsed without executing it. Elaboration uses the selected module's
// supported constant environment, and always retains the original source locations.
type Generate =
    | {kind:'item'; tokens:Token[]; start:Token}
    | {kind:'unsupported'; start:Token}
    | {kind:'logic';tokens:Token[];start:Token}
    | {kind:'block'; name?:string; items:Generate[]; start:Token}
    | {kind:'for'; name:string; header:Token[]; body:Generate; start:Token}
    | {kind:'if'; name:string; condition:Token[]; yes:Generate; no?:Generate; start:Token}
    | {kind:'case'; name:string; expression:Token[]; arms:{values:Token[][]; body:Generate; fallback:boolean}[]; start:Token};
function parseGenerate(ts:Token[], i:number, numbering:{next:number}, depth=0, branch=false):{item:Generate;next:number}{
    if(depth>64)throw Error('Generate nesting limit');
    i=skipAttributes(ts,i);const start=ts[i];if(!start)throw Error('Missing generate item');
    const parse=(at:number, branch=false)=>parseGenerate(ts,at,numbering,depth+1,branch);
    if(start.text==='begin'){
        i++;let name:string|undefined;
        if(ts[i]?.text===':'){if(!id(ts[i+1]))throw Error('Invalid generate label');name=ts[i+1].text;i+=2;}
        if(!branch){const implicit=`genblk${++numbering.next}`;name??=implicit;}
        const items:Generate[]=[],children={next:0};
        while(i<ts.length&&ts[i].text!=='end'){const x=parseGenerate(ts,i,children,depth+1);items.push(x.item);i=x.next;}
        if(ts[i++]?.text!=='end')throw Error('Missing generate end');
        if(ts[i]?.text===':'){if(!id(ts[i+1]))throw Error('Invalid end label');i+=2;}
        return{item:{kind:'block',name,items,start},next:i};
    }
    if(start.text==='casez'||start.text==='casex'){let next=i+1,level=1;for(;next<ts.length&&level;next++){if(['case','casez','casex'].includes(ts[next].text))level++;else if(ts[next].text==='endcase')level--;}if(level)throw Error('Missing generate endcase');if(!branch)numbering.next++;return{item:{kind:'unsupported',start},next};}
    if(start.text==='for'||start.text==='if'||start.text==='case'){
        const name=`genblk${branch?numbering.next:++numbering.next}`,g=group(ts,i+1);i=g.next;
        if(start.text==='for'){const b=parse(i,true);return{item:{kind:'for',name,header:g.inner,body:b.item,start},next:b.next};}
        if(start.text==='if'){const y=parse(i,true);i=y.next;let no:Generate|undefined;if(ts[i]?.text==='else'){const n=parse(i+1,true);no=n.item;i=n.next;}return{item:{kind:'if',name,condition:g.inner,yes:y.item,no,start},next:i};}
        const arms:{values:Token[][];body:Generate;fallback:boolean}[]=[];
        while(i<ts.length&&ts[i].text!=='endcase'){
            const fallback=ts[i].text==='default';let values:Token[][]=[];
            if(fallback){i++;if(ts[i]?.text===':')i++;}
            else{const from=i;while(i<ts.length&&ts[i].text!==':'){if(['(','[','{'].includes(ts[i].text)){i=group(ts,i).next;continue;}if(['endcase',';','?'].includes(ts[i].text))throw Error('Unsupported generate case label');i++;}if(ts[i]?.text!==':')throw Error('Missing case colon');values=split(ts.slice(from,i));i++;}
            const b=parse(i,true);arms.push({values,body:b.item,fallback});i=b.next;
        }
        if(ts[i++]?.text!=='endcase')throw Error('Missing generate endcase');return{item:{kind:'case',name,expression:g.inner,arms,start},next:i};
    }
    const assertion=assertionEnd(ts,i);if(assertion!==i)return{item:{kind:'unsupported',start},next:assertion};
    if(['always','always_ff','always_comb','always_latch','initial','final'].includes(start.text)){
        // Never reinterpret procedural statements as structural instances.
        const next=proceduralEnd(ts,i);return{item:{kind:'logic',tokens:ts.slice(i,next),start},next};
    }
    const blocks:Record<string,string>={function:'endfunction',task:'endtask',class:'endclass',property:'endproperty',sequence:'endsequence',checker:'endchecker',clocking:'endclocking',covergroup:'endgroup'};
    if(Object.hasOwn(blocks,start.text)){let next=i+1;while(next<ts.length&&ts[next].text!==blocks[start.text])next++;if(next===ts.length)throw Error(`Missing ${blocks[start.text]}`);next++;if(ts[next]?.text===':')next+=2;return{item:{kind:'unsupported',start},next};}
    if(['end','endgenerate','endcase','else','generate','casez','casex'].includes(start.text))throw Error(`Unsupported generate boundary ${start.text}`);
    const stop=statementEnd(ts,i);return{item:{kind:'item',tokens:ts.slice(i,stop),start},next:stop+1};
}
interface GenerateScope {prefix:string; constants:Map<string,number>; names:Map<string,string>; unknown:Set<string>}
function elaborateGenerate(d:Definition,env:Map<string,number>,ds:Diagnostic[]):Definition{
    if(!d.generates.length)return d;
    const out:Definition={...d,instances:[...d.instances],signals:[...d.signals],logic:[...d.logic]};
    let work=0;const limit=2048,tokenLimit=500000;let tokens=0;
    const warn=(t:Token,message:string)=>{diag(ds,loc(d.source,t),message);out.uncertain=true;};
    const charge=(n=1)=>{work+=n;if(work>limit||tokens>tokenLimit)throw Error('Generate expansion limit (2048 items / 500000 tokens)');};
    const scoped=(parent:GenerateScope,name:string):GenerateScope=>({prefix:parent.prefix+name+'.',constants:new Map(parent.constants),names:new Map(parent.names),unknown:new Set(parent.unknown)});
    const number=(t:Token,n:number):Token=>({...t,text:String(n),kind:'number'});
    const substitute=(ts:Token[],scope:GenerateScope):Token[]=>{
        tokens+=ts.length;if(tokens>tokenLimit)throw Error('Generate token limit');
        return ts.map((t,i)=>{if(t.kind!=='id'||ts[i-1]?.text==='.'||ts[i-1]?.text==='::'||ts[i+1]?.text==='::')return t;
            if(scope.unknown.has(t.text))return {...t,text:scope.prefix+'<unresolved:'+t.text+'>'};
            if(scope.names.has(t.text))return {...t,text:scope.names.get(t.text)!};
            if(scope.constants.has(t.text))return number(t,scope.constants.get(t.text)!);return t;});
    };
    const evalConst=(ts:Token[],scope:GenerateScope)=>integer(ts,scope.constants);
    function sequence(items:Generate[],scope:GenerateScope){
        // Predeclare local objects before processing connections (forward references, scope isolation).
        const parsed=new Map<Generate,Instance[]>(),signals=new Map<Generate,Decl[]>();
        for(const item of items){if(item.kind!=='item'||!item.tokens.length)continue;const part=item.tokens,t=part[0];
            if(types.has(t.text)){const before=ds.length,decl=declarations(part,d.source,ds);if(ds.length!==before)out.uncertain=true;signals.set(item,decl);for(const p of decl){scope.names.set(p.name,scope.prefix+p.name);scope.constants.delete(p.name);scope.unknown.delete(p.name);}}
            else if(!['parameter','localparam','genvar','assign','import','typedef','assert','assume','cover','bind','return'].includes(t.text)){const inst=parseInstances(part,d.source);if(inst){parsed.set(item,inst);for(const p of inst){scope.names.set(p.name,scope.prefix+p.name);scope.constants.delete(p.name);scope.unknown.delete(p.name);}}}
        }
        // Local parameters are evaluated in declaration order before instance expressions.
        for(const item of items)if(item.kind==='item'&&['parameter','localparam'].includes(item.tokens[0]?.text)){
            const defs=new Map<string,Token[]>(),locals=new Set<string>(),before=ds.length;parameters(item.tokens,defs,d.source,ds,locals);if(ds.length!==before)out.uncertain=true;
            for(const [name,expr]of defs){const value=evalConst(expr,scope);scope.constants.delete(name);scope.names.delete(name);scope.unknown.delete(name);if(value===undefined){scope.unknown.add(name);warn(item.start,`Unresolved generate parameter ${scope.prefix+name}`);}else scope.constants.set(name,value);}
        }
        for(const item of items){charge();if(item.kind!=='item'){visit(item,scope);continue;}
            const part=item.tokens,t=part[0];if(!t||['parameter','localparam','genvar'].includes(t.text))continue;
            if(signals.has(item)){for(const p of signals.get(item)!){out.signals.push({...p,name:scope.prefix+p.name,range:p.range?substitute(p.range,scope):undefined});}if(part.some(t=>t.text==='='))warn(t,'Generate declaration initializer is not analyzed');continue;}
            if(parsed.has(item)){for(const inst of parsed.get(item)!){charge();out.instances.push({...inst,name:scope.prefix+inst.name,scopeNames:new Map(scope.names),bindings:inst.bindings.map(b=>({...b,expression:substitute(b.expression,scope)})),overrides:inst.overrides.map(b=>({...b,expression:substitute(b.expression,scope)})),dimensions:inst.dimensions?.map(t=>substitute(t,scope))});}continue;}
            if(t.text==='assign'){out.logic.push(substitute(part,scope));continue;}
            warn(t,`Unsupported generate item ${t.text}; skipped`);
        }
    }
    function branch(body:Generate,parent:GenerateScope,name:string,index?:number){const label=body.kind==='block'?body.name??name:name;if(index===undefined&&(body.kind==='if'||body.kind==='case')){visit({...body,name},parent);return;}const scope=scoped(parent,label+(index===undefined?'':`[${index}]`));sequence(body.kind==='block'?body.items:[body],scope);}
    function visit(item:Generate,scope:GenerateScope){
        if(item.kind==='unsupported'){warn(item.start,'Unsupported generate item; block skipped');return;}
        if(item.kind==='logic'){out.logic.push(substitute(item.tokens,scope));return;}
        if(item.kind==='item'){sequence([item],scope);return;}
        if(item.kind==='block'){branch(item,scope,item.name??'genblk');return;}
        if(item.kind==='if'){const condition=evalConst(item.condition,scope);if(condition===undefined){warn(item.start,'Unresolved generate if condition; branches not elaborated');return;}const body=condition?item.yes:item.no;if(body)branch(body,scope,item.name);return;}
        if(item.kind==='case'){const value=evalConst(item.expression,scope),arms=item.arms.map(a=>({...a,evaluated:a.values.map(v=>evalConst(v,scope))}));if(value===undefined||arms.some(a=>a.evaluated.some(v=>v===undefined))||arms.filter(a=>a.fallback).length>1){warn(item.start,'Unresolved generate case; branches not elaborated');return;}const match=arms.find(a=>!a.fallback&&a.evaluated.includes(value))??arms.find(a=>a.fallback);if(match)branch(match.body,scope,item.name);return;}
        const parts=split(item.header,';');const init=parts[0]?.[0]?.text==='genvar'?parts[0].slice(1):parts[0];
        if(parts.length!==3||!init||!id(init[0])||init[1]?.text!=='='){warn(item.start,'Unsupported generate for initializer');return;}
        const variable=init[0].text,first=evalConst(init.slice(2),scope),step=parts[2];
        if(first===undefined){warn(item.start,'Unresolved generate for initializer');return;}
        const loop={...scope,constants:new Map(scope.constants),names:new Map(scope.names),unknown:new Set(scope.unknown)};loop.names.delete(variable);loop.unknown.delete(variable);
        const values:number[]=[],seen=new Set<number>();let value=first;
        while(true){loop.constants.set(variable,value);const condition=evalConst(parts[1],loop);if(condition===undefined){warn(item.start,'Unresolved generate for condition');return;}if(!condition)break;
            if(seen.has(value)||values.length>=limit){warn(item.start,'Generate for is cyclic or exceeds 2048 iterations; not elaborated');return;}seen.add(value);values.push(value);
            let next:number|undefined;
            if(step.length===2&&((step[0].text===variable&&['++','--'].includes(step[1].text))||(step[1].text===variable&&['++','--'].includes(step[0].text))))next=value+(step.some(t=>t.text==='++')?1:-1);
            else if(step[0]?.text===variable){const rhs=evalConst(step.slice(2),loop);if(rhs!==undefined){if(step[1]?.text==='=')next=rhs;else if(step[1]?.text==='+=')next=value+rhs;else if(step[1]?.text==='-=')next=value-rhs;}}
            if(next===undefined||!Number.isSafeInteger(next)){warn(item.start,'Unsupported generate for step');return;}value=next;
        }
        for(const index of values){charge();loop.constants.set(variable,index);branch(item.body,loop,item.name,index);}
    }
    const root:GenerateScope={prefix:'',constants:new Map(env),names:new Map(),unknown:new Set()};
    // Each top-level construct is transactional: a limit must not expose a truncated loop as a complete one.
    for(const item of d.generates){const sizes=[out.instances.length,out.signals.length,out.logic.length];try{visit(item,root);}catch(e){out.instances.length=sizes[0];out.signals.length=sizes[1];out.logic.length=sizes[2];warn(item.start,`Generate skipped: ${String(e)}`);}}
    out.instances.sort((a,b)=>a.location.start-b.location.start);
    return out;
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
        // Per-file numeric definitions and conditional presence are safe only when known.
        // An absent external definition is not proof of an inactive branch.
        const values=new Map<string,string|undefined>(Object.entries(macros)), absent=new Set<string>();
        const stack:{parent:boolean;active:boolean;taken:boolean;otherwise:boolean}[]=[];
        const active=()=>stack.at(-1)?.active??true;
        const warn=(t:Token,msg:string)=>{diag(diagnostics,loc(source,t),msg+'; source excluded');macroUnsafe=true;};
        const defined=(name:string)=>values.has(name)?true:absent.has(name)?false:undefined;
        for (let ti=0;ti<l.tokens.length;ti++) {
            const t=l.tokens[ti];
            if(t.kind!=='macro'){if(active())ts.push(t);continue;}
            const command=t.text.slice(1);
            if(directives.has(command)){
                const end=source.text.slice(t.end).search(/[\r\n]/),lineEnd=end<0?source.text.length:t.end+end;
                const rest=source.text.slice(t.end,lineEnd).replace(/\/\/.*$/,'').trim();
                const wasActive=active();
                // Directives are line-based here; multiline macros and include expansion remain unsupported.
                while(ti+1<l.tokens.length&&l.tokens[ti+1].start<lineEnd)ti++;
                if(command==='ifdef'||command==='ifndef'){
                    const valid=/^[A-Za-z_]\w*$/.test(rest),known=valid?defined(rest):undefined;
                    if(wasActive&&known===undefined)warn(t,`Unresolved preprocessor condition ${rest||command}`);
                    if(stack.length>=128){warn(t,'Preprocessor nesting limit');break;}
                    const taken=wasActive&&known!==undefined&&(command==='ifdef'?known:!known);
                    stack.push({parent:wasActive,active:taken,taken,otherwise:false});continue;
                }
                if(command==='elsif'||command==='else'||command==='endif'){
                    const frame=stack.at(-1);if(!frame){warn(t,`Unexpected preprocessor ${command}`);continue;}
                    if(command==='endif'){if(rest)warn(t,'Unexpected endif argument');stack.pop();continue;}
                    if(frame.otherwise){warn(t,`Unexpected ${command} after else`);continue;}
                    if(command==='else'){if(rest)warn(t,'Unexpected else argument');frame.otherwise=true;frame.active=frame.parent&&!frame.taken;frame.taken||=frame.active;continue;}
                    const known=/^[A-Za-z_]\w*$/.test(rest)?defined(rest):undefined;
                    if(frame.parent&&!frame.taken&&known===undefined)warn(t,`Unresolved preprocessor condition ${rest||command}`);
                    frame.active=frame.parent&&!frame.taken&&known===true;frame.taken||=frame.active;continue;
                }
                if(!wasActive)continue;
                if(command==='timescale'&&/^\d+\s*(?:s|ms|us|ns|ps|fs)\s*\/\s*\d+\s*(?:s|ms|us|ns|ps|fs)$/.test(rest))continue;
                if(command==='default_nettype'&&/^(?:none|wire)$/.test(rest))continue;
                if(command==='define'){
                    const m=/^([A-Za-z_]\w*)(?:\s+(\d+))?$/.exec(rest);
                    if(m){values.set(m[1],m[2]);absent.delete(m[1]);continue;}
                }
                if(command==='undef'&&/^[A-Za-z_]\w*$/.test(rest)){values.delete(rest);absent.add(rest);continue;}
                warn(t,`Unsupported preprocessor directive or macro ${t.text}`);continue;
            }
            if(!active())continue;
            const value=values.get(command);
            if(value!==undefined&&/^\d+$/.test(value))ts.push({...t,text:value,kind:'number'});
            else warn(t,`Unsupported preprocessor directive or macro ${t.text}`);
        }
        if(stack.length){diag(diagnostics,{uri:source.uri,start:0,end:0},'Unclosed preprocessor conditional; source excluded');macroUnsafe=true;}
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
            const d: Definition = { name: name.text, kind, source, location: loc(source, name), span: {uri:source.uri,start:start.start,end:ts[end].end}, ports: [], signals: [], params: new Map(), localparams: new Set(), instances: [], generates: [], modports: new Map(), logic: [], uncertain: false };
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
                const barePorts=d.ports.length>0&&d.ports.every(p=>p.direction==='unknown'&&!p.interfaceType);
                const bodyPorts=new Set<string>();
                const numbering={next:0};
                while (j < body.length) {
                    j=skipAttributes(body,j);if(j>=body.length)throw Error('Attribute without module item');
                    const t = body[j];
                    if (t.text === ';') {
                        j++;
                        continue;
                    }
                    if(t.text==='generate'){
                        j++;
                        while(j<body.length&&body[j].text!=='endgenerate'){const parsed=parseGenerate(body,j,numbering);d.generates.push(parsed.item);j=parsed.next;}
                        if(body[j++]?.text!=='endgenerate')throw Error('Missing endgenerate');
                        continue;
                    }
                    if(['for','if','case','casez','casex','begin'].includes(t.text)){const parsed=parseGenerate(body,j,numbering);d.generates.push(parsed.item);j=parsed.next;continue;}
                    const explicitBlocks: Record<string,string> = {function:'endfunction',task:'endtask',class:'endclass',property:'endproperty',sequence:'endsequence',checker:'endchecker',clocking:'endclocking',covergroup:'endgroup'};
                    if (Object.hasOwn(explicitBlocks,t.text)) {
                        // Known scope boundary: skip unsupported contents, never treat nested statements as module instances.
                        let depth=1,k=j+1;for(;k<body.length&&depth;k++){if(body[k].text===t.text)depth++;else if(body[k].text===explicitBlocks[t.text])depth--;}
                        if(depth)throw Error(`Missing ${explicitBlocks[t.text]}`);
                        diag(diagnostics,loc(source,t),`Unsupported structural construct ${t.text}; block skipped`);d.uncertain=true;j=k;
                        if(body[j]?.text===':'&&id(body[j+1]))j+=2;
                        continue;
                    }
                    if(t.text==='genvar'){j=statementEnd(body,j)+1;continue;}
                    if (t.text==='typedef') {
                        diag(diagnostics,loc(source,t),`Unsupported structural declaration ${t.text}; declaration skipped`);d.uncertain=true;j=statementEnd(body,j)+1;continue;
                    }
                    if (['for','if','case','package'].includes(t.text)) {
                        diag(diagnostics, loc(source, t), `Unsupported structural construct ${t.text}; remainder of definition not analyzed`);
                        d.uncertain = true;
                        break;
                    }
                    const assertion=assertionEnd(body,j);if(assertion!==j){diag(diagnostics,loc(source,t),'Assertion preserved in source; assertion semantics not analyzed');d.uncertain=true;j=assertion;continue;}
                    if (['always', 'always_ff', 'always_comb', 'always_latch', 'initial','final'].includes(t.text)) {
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
                    else if (directions.has(t.text)&&barePorts) {
                        const before=diagnostics.length,ports=declarations(part,source,diagnostics);
                        if(diagnostics.length!==before)d.uncertain=true;
                        for(const p of ports){const index=d.ports.findIndex(q=>q.name===p.name);if(index<0||bodyPorts.has(p.name)){diag(diagnostics,p.location,`Unmatched or duplicate body port ${p.name}`);d.uncertain=true;}else{d.ports[index]=p;bodyPorts.add(p.name);}}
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
                diag(diagnostics, d.location, 'Port direction is missing or unsupported');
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
/** Select the lexical module containing a UTF-16 cursor; no speculative
 * analysis of every module in a file. Duplicate local definitions are ambiguous. */
export function moduleAt(project:Project,uri:string,offset:number):string|undefined {
    const candidates=[...project.definitions.values()].flat().filter(d=>d.kind==='module'&&d.source.uri===uri&&d.span.start<=offset&&offset<d.span.end);
    if(candidates.length!==1)return;
    const d=candidates[0];return project.definitions.get(d.name)?.filter(x=>x.kind==='module'&&x.source.uri===uri).length===1?d.name:undefined;
}
function envFor(d: Definition, overrides: Binding[] = [], parent = new Map<string, number>()): Map<string, number> {
    const env = new Map<string, number>(), bound = new Map<string, Binding>();
    if (overrides.length) {
        const names = [...d.params.keys()].filter(k => !d.localparams.has(k));
        overrides.forEach((binding, i) => {
            const name = binding.name || names[i];
            if (name && !bound.has(name)) bound.set(name, binding);
        });
    }
    for (const [k, v] of d.params) {
        const o = d.localparams.has(k) ? undefined : bound.get(k);
        const value = integer(o?.expression ?? v, o ? parent : env);
        if (value !== undefined) env.set(k, value);
    }
    return env;
}

function bindText(ts: Token[]): string { return ts.map(t => t.text.startsWith('\\') ? t.text + ' ' : t.text).join('').trimEnd(); }
function nodeParameters(def: Definition | undefined, env: Map<string, number> | undefined, overrides: Binding[] = []): Parameter[] {
    if (!def || !env) return overrides.flatMap((b,i) => b.wildcard ? [] : [{name:b.name ?? `#${i}`, value:bindText(b.expression) || '(empty)'}]);
    const names = [...def.params.keys()].filter(k=>!def.localparams.has(k));
    return [...def.params].map(([name,expr])=>{
        const override = def.localparams.has(name) ? undefined : overrides.find((b,i)=>b.name===name || !b.name && !b.wildcard && i===names.indexOf(name));
        return {name, value:env.has(name)?String(env.get(name)):bindText(override?.expression??expr)||'(empty)', local:def.localparams.has(name)};
    });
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
    return; const a = integer(s[0], env), b = integer(s[1], env); return a === undefined || b === undefined ? undefined : [a,b]; }
export function analyze(project: Project, uri: string, module: string): Design {
    const diagnostics = [...project.diagnostics], nodes: Node[] = [], nets = new Map<string, Net>(), issues: Issue[] = [];
    const localDefinitions = project.definitions.get(module)?.filter(x => x.source.uri === uri && x.kind === 'module');
    const definition = localDefinitions?.length===1?localDefinitions[0]:undefined;
    if (!definition)
        return { module, nodes, nets: [], issues, diagnostics, reliable: false };
    const interfaceAttachments: import('./model').InterfaceAttachment[] = [];
    const interfaceSignals = new Map<string, {group: string; interfaceType: string}>();
    const env = envFor(definition), d=elaborateGenerate(definition,env,diagnostics), decls = new Map<string, Decl>(), ranges = new Map<string, [
        number,
        number
    ] | undefined>();
    const rangeOrders=new Map<string,number>();
    let incomplete = project.unreliableSources.has(uri) || d.uncertain || (project.definitions.get(module)?.length ?? 0) > 1;
    const unique = (name: string) => { const a = project.definitions.get(name); return a?.length === 1 && !project.unreliableSources.has(a[0].source.uri) ? a[0] : undefined; };
    const addSignal = (name: string, decl: Decl, e: Map<string, number>) => { if (decls.has(name)) {
        diag(diagnostics, decl.location, `Duplicate signal ${name}`);
        incomplete = true;
        return;
    } decls.set(name, decl); const b=bounds(decl,e);ranges.set(name,b?[Math.min(...b),Math.max(...b)]:undefined);if(b)rangeOrders.set(name,Math.sign(b[1]-b[0])); const w = width(decl, e); if (w === undefined) {diag(diagnostics, decl.location, `Unresolved packed width for ${name}`);incomplete=true;} nets.set(name, { id: stable(module, 'net', name), name, width: w, endpoints: [], uncertain: w === undefined, group: interfaceSignals.get(name)?.group, location: decl.location }); };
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
    ], order?:number) { const n = nets.get(name); if (!n) {
        p.status = 'unknown';
        diag(diagnostics, p.location, `Unresolved signal ${name}`);
        incomplete = true;
        return;
    } const r = ranges.get(name); if (range && (!r || range[0] < r[0] || range[1] > r[1] || order&&order!==rangeOrders.get(name))) {
        p.status = 'unknown';
        diag(diagnostics, p.location, `Unresolved, reversed or out-of-range selection ${name}`);
        n.uncertain = true;
        incomplete = true;
        return;
    } const actual = range ? range[1] - range[0] + 1 : n.width; const role: Endpoint['role'] = p.direction === 'inout' ? 'both' : p.direction === 'unknown' ? 'unknown' : (node.kind === 'top' ? p.direction === 'input' : p.direction === 'output') ? 'driver' : 'consumer'; if (p.width === undefined || actual === undefined || p.width !== actual || role === 'unknown') {
        p.status = 'unknown';
        n.uncertain = true;
        diag(diagnostics, p.location, `Uncertain width or direction for ${name}`);
        // The literal binding to this declared signal is known; electrical role/width is not.
        n.endpoints.push({node:node.id,port:p.id,role:'unknown',range});
        p.reference=name;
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
    // Find static hierarchy prefixes without treating a packed select as a scope.
    function pathPrefixes(ts:Token[]):{name:string;next:number}[]{
        if(!id(ts[0]))return [];
        let name=ts[0].text,i=1;const out=[{name,next:i}];
        while(i<ts.length){
            if(ts[i].text==='.'&&id(ts[i+1])){name+='.'+ts[i+1].text;i+=2;}
            else if(ts[i].text==='['){const g=group(ts,i),index=integer(g.inner,env);if(index===undefined)break;name+=`[${index}]`;i=g.next;}
            else break;
            out.push({name,next:i});
        }
        return out;
    }
    function reference(ts: Token[]): {name:string;range?:[number,number];order?:number}|undefined {
        if(!id(ts[0]))return;
        let name=ts[0].text,i=1;
        try {
        const candidate=pathPrefixes(ts).reverse().find(p=>decls.has(p.name)||instanceNodes.has(p.name));
        if(candidate){name=candidate.name;i=candidate.next;}
        else if(ts[i]?.text==='.'&&id(ts[i+1])){name+='.'+ts[i+1].text;i+=2;}
        // A declared object may have members not electrically resolved. Preserve the old
        // unresolved member reference path rather than attaching it to the whole object.
        if(ts[i]?.text==='.'&&id(ts[i+1])){name+='.'+ts[i+1].text;i+=2;}
        if(i===ts.length)return {name};
        if(ts[i]?.text!=='[')return;
        const g = group(ts, i);
        if (g.next !== ts.length)
            return;
        for(const op of ['+:','-:']){const indexed=split(g.inner,op);if(indexed.length===2){const start=integer(indexed[0],env),size=integer(indexed[1],env);if(start===undefined||size===undefined||size<1)return;const end=start+(op==='+:'?size-1:1-size);if(!Number.isSafeInteger(end))return;return{name,range:[Math.min(start,end),Math.max(start,end)]};}}
        const sides = split(g.inner, ':');
        if (sides.length > 2)
            return;
        const a = integer(sides[0], env), b = sides.length === 2 ? integer(sides[1], env) : a;
        if (a === undefined || b === undefined)
            return;
        return { name, range: [Math.min(a, b), Math.max(a, b)],order:sides.length===2?Math.sign(b-a):undefined };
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
        const node: Node = { id: stable(module, 'instance', inst.name), name: inst.name+(inst.dimensions?.map(t=>`[${txt(t).replace(/\s+/g,'')}]`).join('')??''), type: inst.type, kind: 'instance', parameters: nodeParameters(def, ie, inst.overrides), ports: [], location: inst.location, unresolved: !def, interfaceInstance: def?.kind === 'interface', definition: def?.kind === 'module' && !project.unreliableSources.has(def.source.uri) && /\.(?:svh?|vh?)$/i.test(def.source.uri) ? def.location : undefined };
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
    // Interface identity is the actual static object path in this module scope,
    // never the type name or the formal port name. Keep the electrical model intact.
    const owners = new Map<string, import('./model').InterfaceAttachment>();
    function addOwner(node:Node, name:string, object:string, uncertain:boolean, location=node.location){
        if(owners.has(object))return;
        const a={node:node.id,name,object,location,uncertain,owner:true,ports:[]};
        owners.set(object,a);interfaceAttachments.push(a);
    }
    const instanceDeclarations=new Map(d.instances.map(i=>[i.name,i]));
    const externalInterfaces=new Map(d.ports.filter(p=>p.interfaceType).map(p=>[p.name,p]));
    const pendingObjectBindings:{node:Node;name:string;location:Location;exp:Token[];ports:string[]}[]=[];
    for(const p of externalInterfaces.values())addOwner(top,p.name,p.name,!unique(p.interfaceType!)||!!p.modport&&!unique(p.interfaceType!)?.modports.has(p.modport),p.location);
    for(const inst of d.instances){const node=instanceNodes.get(inst.name);if(node?.interfaceInstance)addOwner(node,inst.name,inst.name,!!inst.dimensions?.length);}
    // Resolve only the hierarchy actually requested by a binding. Index each
    // encountered scope once per constant environment, without expanding its
    // entire recursive instance tree or treating a scalar field as an object.
    const childScopes=new Map<string,{instances:Map<string,Instance|null>;decls:Map<string,Decl|null>;partial:boolean}>();
    function childScope(def:Definition,values:Map<string,number>){
        const key=stable(def.name,JSON.stringify([...values].sort(([a],[b])=>a.localeCompare(b))));
        let result=childScopes.get(key);if(result)return result;
        const elaborated=elaborateGenerate(def,values,[]),instances=new Map<string,Instance|null>(),decls=new Map<string,Decl|null>();
        for(const i of elaborated.instances)instances.set(i.name,instances.has(i.name)?null:i);
        for(const p of [...elaborated.ports,...elaborated.signals])decls.set(p.name,decls.has(p.name)?null:p);
        result={instances,decls,partial:elaborated.uncertain};childScopes.set(key,result);return result;
    }
    function interfaceIdentity(exp:Token[],typed:boolean):{object:string;uncertain:boolean;view?:string}|undefined{
        // Escaped hierarchical names cannot safely be reconstructed by joining dots.
        if(exp.length>1&&exp.some(t=>t.text.startsWith('\\')))return;
        const paths=pathPrefixes(exp),last=paths.at(-1);
        if(!last||last.next!==exp.length||paths.some(p=>decls.has(p.name)&&!decls.get(p.name)?.interfaceType))return;
        const actual=[...paths].reverse().find(p=>externalInterfaces.has(p.name)||instanceNodes.has(p.name));
        if(!actual)return;
        const node=instanceNodes.get(actual.name),external=externalInterfaces.get(actual.name),root=instanceDeclarations.get(actual.name);
        let cursor=paths.indexOf(actual),def=unique(node?.type??external?.interfaceType??''),view=external?.modport;
        let values=def?envFor(def,root?.overrides??[],env):env,dimensionEnv=env,dims=root?.dimensions??[];
        let uncertain=!def||!!root&&!!def&&invalidOverrides(def,root.overrides,env);
        let proven=def?.kind==='interface',unknownPath=false;
        for(;;){
            // Select every dimension in the declaration's parent constant environment.
            // Unknown bounds are not proof of an invalid index; keep the exact path uncertain.
            for(const dim of dims){
                if(exp[paths[cursor].next]?.text!=='[')return;
                const index=integer(group(exp,paths[cursor].next).inner,env),sides=split(dim,':');
                if(index===undefined||sides.length>2)return;
                const a=integer(sides[0],dimensionEnv),b=sides.length===2?integer(sides[1],dimensionEnv):undefined;
                if(sides.length===1){if(index<0||a!==undefined&&index>=a)return;if(a===undefined)uncertain=true;}
                else if(a!==undefined&&b!==undefined){if(index<Math.min(a,b)||index>Math.max(a,b))return;}
                else uncertain=true;
                cursor++;
            }
            if(cursor===paths.length-1)break;
            if(exp[paths[cursor].next]?.text!=='.')return;
            if(!def){unknownPath=true;uncertain=true;cursor=paths.length-1;break;}
            const nextName=exp[paths[cursor].next+1]?.text;
            // A modport is a view of the current object, not another child.
            if(def.kind==='interface'&&def.modports.has(nextName)){
                if(cursor+1!==paths.length-1)return;
                if(view&&view!==nextName)uncertain=true;
                view=nextName;break;
            }
            const scope=childScope(def,values),prefix=paths[cursor].name+'.';
            const child=paths.slice(cursor+1).reverse().find(p=>{
                const name=p.name.slice(prefix.length);return scope.instances.has(name)||scope.decls.has(name);
            });
            if(!child){
                if(!scope.partial)return;
                unknownPath=true;uncertain=true;cursor=paths.length-1;break;
            }
            const name=child.name.slice(prefix.length),inst=scope.instances.get(name),decl=scope.decls.get(name);
            // Ambiguous declarations and known scalar members never become object identities.
            if(scope.instances.has(name)&&scope.decls.has(name)||inst===null||decl===null||decl&&!decl.interfaceType)return;
            if(!inst&&!decl)return;
            cursor=paths.indexOf(child);dimensionEnv=values;dims=inst?.dimensions??[];
            def=unique(inst?.type??decl?.interfaceType??'');
            values=def?envFor(def,inst?.overrides??[],dimensionEnv):dimensionEnv;
            view=decl?.modport;proven=def?.kind==='interface';
            // Nested formal ports are aliases; their actual physical identity is not elaborated.
            uncertain||=!def||!!decl||!!inst&&!!def&&invalidOverrides(def,inst.overrides,dimensionEnv);
        }
        const object=paths[cursor].name,whole=object===actual.name;
        if(!unknownPath&&def&&def.kind!=='interface')return;
        // An unknown nested path needs typed evidence or a previously identified
        // exact object. Never identify siblings merely by a common prefix.
        if(!typed&&!owners.has(object)&&!proven&&!whole)return;
        if(unknownPath&&!typed&&!owners.has(object))return;
        uncertain||=!whole||unknownPath;
        if(!owners.has(object))addOwner(node??top,whole?(node?.name??actual.name):node?object.slice(actual.name.length).replace(/^\./,''):object,object,uncertain);
        return {object,uncertain:uncertain||owners.get(object)!.uncertain,view};
    }
    function interfaceBinding(node:Node,name:string,location:Location,exp:Token[],ports:string[],typed:boolean,mismatch=false){
        const identity=interfaceIdentity(exp,typed);
        if(typed||identity){
            // Even when the interface type/path cannot be proven, retain a
            // literal static source reference to its enclosing object in the
            // visual projection. It is not a verified interface hyperedge.
            const ref=typed&&!identity?objectReference(exp):undefined,owner=ref?(instanceNodes.get(ref.root)??top):undefined;
            const fallback=ref&&owner&&owner!==node?{node:owner.id,path:ref.path,name:owner===top?ref.path:ref.path===ref.root?ref.root:ref.path.slice(ref.root.length).replace(/^\./,''),location:owner.location}:undefined;
            interfaceAttachments.push({node:node.id,name,location,object:identity?.object,expression:exp.length?bindText(exp):undefined,uncertain:mismatch||!identity||identity.uncertain||!typed,ports,fallback});
        }
        else pendingObjectBindings.push({node,name,location,exp,ports});
    }
    function objectReference(ts: Token[]): { root: string; path: string; key: string } | undefined {
        const prefixes=pathPrefixes(ts),complete=prefixes.at(-1);
        if(!complete||complete.next!==ts.length)return;
        const root=prefixes.reverse().find(p=>instanceNodes.has(p.name)||externalInterfaces.has(p.name));
        if(!root)return;
        const path=ts.some(t=>t.text.startsWith('\\'))?bindText(ts):complete.name;
        // Canonical static paths also unify a generated local reference with the same
        // explicit hierarchical reference from outside that generate block.
        const key=JSON.stringify((ts.some(t=>t.text.startsWith('\\'))?ts:lex({uri:d.source.uri,text:path}).tokens).map(t=>t.text));
        return {root:root.name,path,key};
    }
    function linkReference(node: Node, port: Port, ts: Token[]) {
        const ref = objectReference(ts);
        if (!ref) return;
        const root = instanceNodes.get(ref.root)??top;
        if (root === node) return;
        port.reference = ref.path;
        let n = referenceNets.get(ref.key);
        if (!n) {
            const existing = root.ports.find(p=>p.referenceOnly&&p.reference===ref.path);
            const anchor: Port = existing ?? { id: stable(root.id, 'reference', ref.key), name: root===top||ref.path===ref.root ? ref.path : ref.path.slice(ref.root.length).replace(/^\./, ''), direction: 'unknown', status: 'unknown', location: root.location, reference: ref.path, referenceOnly: true };
            if(!existing)root.ports.push(anchor);
            n = { id: stable(module, 'reference', ref.key), name: ref.path, kind: 'reference', group: ref.root, location: port.location, uncertain: true, endpoints: [{node: root.id, port: anchor.id, role: 'unknown'}] };
            referenceNets.set(ref.key, n);
        }
        if (!n.endpoints.some(e => e.port === port.id)) n.endpoints.push({node: node.id, port: port.id, role: 'unknown'});
    }
    function preserveBinding(node:Node,port:Port,exp:Token[]){
        if(!exp.length)return;
        port.reference??=bindText(exp);
        interfaceBinding(node,port.name,port.location,exp,[port.id],false);
        const r=reference(exp);
        if(r&&nets.has(r.name)){attach(node,port,r.name,r.range,r.order);return;}
        linkReference(node,port,exp);
        // Preserve the actual expression for tooltips even when no safe net can be drawn.
        port.reference??=bindText(exp);
    }
    function extraBinding(node:Node,b:Binding,i:number){
        if(b.wildcard)return;
        const name=b.name??`#${i}`,id=stable(node.id,'unresolved-binding',name,String(i));
        const port:Port={id,name,direction:'unknown',location:b.location,status:b.expression.length?'unknown':'open'};
        node.ports.push(port);preserveBinding(node,port,b.expression);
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
                    const port: Port = { id: stable(node.id, b.name ?? `#${i}`), name: b.name ?? `#${i}`, direction: 'unknown', location: b.location, status: b.expression.length ? 'unknown' : 'open' };
                    if (node.ports.some(p => p.id === port.id)) continue;
                    node.ports.push(port);
                    preserveBinding(node,port,b.expression);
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
            inst.bindings.forEach((b,i)=>extraBinding(node,b,i));
            incomplete = true;
            continue;
        }
        const formalNames=new Set(def.ports.map(p=>p.name)), namedBindings=new Map(inst.bindings.filter(b=>b.name!==undefined).map(b=>[b.name!,b])), wildcardBinding=inst.bindings.find(b=>b.wildcard);
        for (const [i,b] of inst.bindings.entries())
            if (b.name ? !formalNames.has(b.name) : !b.wildcard && i>=def.ports.length) {
                if(b.name)diag(diagnostics, b.location, `Unknown port ${b.name}`);
                extraBinding(node,b,i);
                incomplete = true;
            }
        for (const [i, p] of def.ports.entries()) {
            const positional=inst.bindings[i];
            const b = namedBindings.get(p.name) ?? (positional&&!positional.name&&!positional.wildcard?positional:undefined);
            const wildcard = !b ? wildcardBinding : undefined;
            const exp = b?.expression ?? (wildcard ? [{ text: inst.scopeNames?.get(p.name)??p.name, kind: 'id' as const, start: wildcard.location.start, end: wildcard.location.end }] : []);
            const pd = { ...p, location: b?.location ?? wildcard?.location ?? inst.location };
            if (p.interfaceType) {
                const startPort=node.ports.length;
                const identity=interfaceIdentity(exp,true),object=identity?.object;
                const candidate = object!==undefined ? instanceDeclarations.get(object) : undefined;
                const interfaceInstance = candidate&&!candidate.dimensions?.length&&unique(candidate.type)?.kind==='interface'?candidate:undefined;
                const interfaceDecl = object!==undefined ? externalInterfaces.get(object) : undefined;
                const boundType = interfaceInstance?.type ?? interfaceDecl?.interfaceType;
                const compatible=!!identity&&!identity.uncertain&&boundType===p.interfaceType&&(!identity.view||identity.view===p.modport);
                const boundDef=interfaceInstance?unique(interfaceInstance.type):undefined;
                const members = interfaceMembers(pd, ie, boundDef&&interfaceInstance?envFor(boundDef,interfaceInstance.overrides,env):undefined);
                for (const m of members) {
                    const mp = makePort(node, m.decl, m.env, `${p.name}.${m.decl.name}`, p.name, p.interfaceType);
                    if (compatible)
                        attach(node, mp, `${object}.${m.decl.name}`);
                    else {
                        mp.status = exp.length ? 'unknown' : 'open';
                        if (exp.length) {
                            diag(diagnostics, mp.location, 'Unresolved or mismatched interface binding');
                            incomplete = true;
                        }
                    }
                }
                // Expand real members when possible; otherwise retain only the explicit source binding.
                if(!members.length) {
                    diag(diagnostics,pd.location,`Interface port ${p.name} cannot be expanded`);
                    incomplete=true;
                    if(objectReference(exp)){
                        const port:Port={id:stable(node.id,p.name),name:p.name,direction:'unknown',location:pd.location,status:'unknown',referenceOnly:true};
                        node.ports.push(port);linkReference(node,port,exp);
                    }
                }
                interfaceBinding(node,p.name,pd.location,exp,node.ports.slice(startPort).map(q=>q.id),true,!!exp.length&&(!compatible||!unique(p.interfaceType)||!!p.modport&&!unique(p.interfaceType)?.modports.has(p.modport)));
                continue;
            }
            const port = makePort(node, pd, ie);
            if(exp.length)port.reference=bindText(exp);
            if (!exp.length) {
                port.status = 'open';
                continue;
            }
            const r = reference(exp);
            if (r) {
                attach(node, port, r.name, r.range,r.order);
                if (port.status === 'unknown'&&!nets.get(r.name)?.endpoints.some(e=>e.port===port.id)) linkReference(node, port, exp);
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
    function reads(ts: Token[],nesting=0): Set<string> | undefined { if(nesting>64)return;const out = new Set<string>(); let expectOperand = true, depth = 0;const conditions:number[]=[]; const binary = new Set(['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', '&&', '||', '==', '!=', '<', '>', '<=', '>=']); for (let i = 0; i < ts.length; i++) {
        const t = ts[i];
        if (expectOperand) {
            if (['+', '-', '~', '!', '&', '|', '^'].includes(t.text))
                continue;
            if(t.text==='{'){let g:ReturnType<typeof group>;try{g=group(ts,i);}catch{return;} for(const item of split(g.inner)){const r=reads(item,nesting+1);if(!r)return;for(const name of r)out.add(name);}i=g.next-1;expectOperand=false;continue;}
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
        else if(t.text==='?'){conditions.push(depth);expectOperand=true;}
        else if(t.text===':'){if(conditions.pop()!==depth)return;expectOperand=true;}
        else if (t.text === ')' && depth > 0) {
            if(conditions.at(-1)===depth)return;depth--;
        }
        else if (binary.has(t.text)) {
            expectOperand = true;
        }
        else
            return;
    } return !expectOperand && depth === 0 && !conditions.length ? out : undefined; }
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
                let i = start + 1;if(t[i]?.text===':'&&id(t[i+1]))i+=2;
                while (i < t.length && t[i].text !== 'end') i = visit(i, depth + 1);
                if (t[i]?.text !== 'end') throw Error('Missing end');
                i++;if(t[i]?.text===':'&&id(t[i+1]))i+=2;return i;
            }
            if (t[start]?.text === 'if') {
                const g = group(t, start + 1), r = reads(g.inner);
                if (!r) throw Error('Unsupported condition');
                r.forEach(x => localRead.add(x));
                const next = visit(g.next, depth + 1);
                return t[next]?.text === 'else' ? visit(next + 1, depth + 1) : next;
            }
            if(['for','foreach','while','repeat','forever','wait','do','case','casez','casex','fork','@','#'].includes(t[start]?.text))throw Error('Unsupported procedural control');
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
    if(!incomplete)for(const [name,n] of nets){
        if(n.uncertain)continue;
        const drivers=n.endpoints.filter(e=>e.role==='driver');
        const sorted=drivers.map(e=>e.range??ranges.get(name)??[0,0]).sort((a,b)=>a[0]-b[0]);
        let high=-Infinity,overlap=false;for(const r of sorted){if(r[0]<=high)overlap=true;high=Math.max(high,r[1]);}
        if(overlap&&n.location)issues.push({name,owner:module,type:'signal',width:n.width,status:'Potential multiple drivers',location:n.location,...interfaceSignals.get(name)});
    }
    if (incomplete) {
        for (const n of nets.values()) n.uncertain = true;
        for (const issue of issues) if (issue.status !== 'Open port') issue.status = 'Unknown connectivity';
    }
    // A typed binding found later can identify an otherwise untyped nested object
    // reference. Retry once, without guessing based on formal names or types.
    for(const a of pendingObjectBindings){const identity=interfaceIdentity(a.exp,false);if(identity)interfaceAttachments.push({node:a.node.id,name:a.name,location:a.location,object:identity.object,expression:bindText(a.exp),uncertain:true,ports:a.ports});}
    const allNets = [...nets.values(), ...referenceNets.values()];
    inferVirtualSides(nodes, allNets);
    return { module, nodes, nets: allNets, interfaceAttachments, issues, diagnostics, reliable: !project.unreliableSources.has(uri), incomplete };
}

/** One immutable parse per file and macro environment. Link only reachable
 * definitions. Explicit compilation units take precedence over discovery. */
export class SourceIndex {
    private cache=new Map<string,{text:string;project:Project}>();
    private signature='';
    parses=0;
    link(sources:Source[], macros:Record<string,string>, primary:ReadonlySet<string>, uri:string, requested:string, probe=false){
        const signature=JSON.stringify(Object.entries(macros).sort());
        if(signature!==this.signature){this.cache.clear();this.signature=signature;}
        const units=new Map<string,Project>(),preferred=new Map<string,Definition[]>(),fallback=new Map<string,Definition[]>();
        for(const source of sources){
            let hit=this.cache.get(source.uri);
            if(!hit||hit.text!==source.text){
                hit={text:source.text,project:parseProject([source],macros)};this.parses++;
                this.cache.set(source.uri,hit);
            }
            units.set(source.uri,hit.project);
            const pool=primary.has(source.uri)||source.uri===uri?preferred:fallback;
            for(const [name,defs] of hit.project.definitions){
                const list=pool.get(name)??[];list.push(...defs);pool.set(name,list);
            }
        }
        if(!probe)for(const key of this.cache.keys())if(!units.has(key))this.cache.delete(key);
        const modules=units.has(uri)?modulesIn(units.get(uri)!,uri):[];
        const chosen=modules.includes(requested)?requested:modules.includes('top')?'top':modules.at(-1);
        const project:Project={definitions:new Map(),diagnostics:[],unreliableSources:new Set(),reliable:true};
        const used=new Set<string>(),pending=new Set<string>(),missing=new Set<string>();
        const include=(file:string)=>{
            if(used.has(file))return;used.add(file);
            const u=units.get(file);if(!u)return;
            project.diagnostics.push(...u.diagnostics);
            if(u.unreliableSources.has(file)){project.unreliableSources.add(file);project.reliable=false;}
        };
        include(uri);
        if(chosen)pending.add(chosen);
        // Set iteration visits appended names. Each type is processed once,
        // even in recursive module graphs. No source-order dependency.
        for(const name of pending){
            const defs=preferred.get(name)??fallback.get(name);
            if(!defs){missing.add(name);continue;}
            project.definitions.set(name,defs);
            for(const def of defs)include(def.source.uri);
            if(defs.length!==1){
                if(new Set(defs.map(d=>d.source.uri)).size>1)for(const d of defs)diag(project.diagnostics,d.location,'Duplicate definition '+name,'error');
                continue;
            }
            const def=defs[0],scope=elaborateGenerate(def,envFor(def),[]);
            for(const p of [...scope.ports,...scope.signals])if(p.interfaceType)pending.add(p.interfaceType);
            for(const i of scope.instances)pending.add(i.type);
        }
        // A parameter override may activate another branch during a nested
        // lookup. Keep all candidates available without selecting duplicates.
        for(const pool of [preferred,fallback])for(const [name,defs] of pool)if(!project.definitions.has(name))project.definitions.set(name,defs);
        for(const [file,u] of units)if(u.unreliableSources.has(file))project.unreliableSources.add(file);
        return {project,modules,chosen,used,missing};
    }
}
