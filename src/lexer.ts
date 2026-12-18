import { Diagnostic, Location, Source } from './model';
export interface Token {
    text: string;
    kind: 'id' | 'number' | 'string' | 'symbol' | 'macro';
    start: number;
    end: number;
}
export function loc(source: Source, t: Token): Location { return { uri: source.uri, start: t.start, end: t.end }; }
/** Immutable UTF-16 line index for unopened documents. CRLF counts as one
 * newline; positions inside a newline are clamped to the preceding line end. */
export function sourcePositionIndex(text:string):(offset:number)=>{line:number;character:number}{
    const starts=[0],ends:number[]=[];
    for(let i=0;i<text.length;i++)if(text[i]==='\r'||text[i]==='\n'){ends.push(i);if(text[i]==='\r'&&text[i+1]==='\n')i++;starts.push(i+1);}
    ends.push(text.length);
    return offset=>{if(!Number.isInteger(offset)||offset<0||offset>text.length)throw RangeError('Source offset outside snapshot');let lo=0,hi=starts.length;while(lo+1<hi){const mid=(lo+hi)>>>1;if(starts[mid]<=offset)lo=mid;else hi=mid;}return {line:lo,character:Math.min(offset,ends[lo])-starts[lo]};};
}
export function lex(source: Source): {
    tokens: Token[];
    diagnostics: Diagnostic[];
} {
    const s = source.text, tokens: Token[] = [], diagnostics: Diagnostic[] = [];
    let i = 0;
    const error = (start: number, message: string) => diagnostics.push({ message, severity: 'error', location: { uri: source.uri, start, end: i } });
    while (i < s.length) {
        if (tokens.length >= 500000) {
            error(i, 'Token limit reached (500,000); analysis stopped');
            break;
        }
        const start = i, c = s[i];
        let kind: Token['kind'] = 'symbol';
        if (/\s/.test(c)) {
            i++;
            continue;
        }
        if (s.startsWith('//', i)) {
            while (i < s.length && s[i] !== '\n' && s[i] !== '\r')
                i++;
            continue;
        }
        if (s.startsWith('/*', i)) {
            const end = s.indexOf('*/', i + 2);
            i = end < 0 ? s.length : end + 2;
            if (end < 0)
                error(start, 'Unterminated comment');
            continue;
        }
        if (c === '"') {
            kind = 'string';
            i++;
            let closed = false;
            while (i < s.length) {
                if (s[i] === '\\')
                    i = Math.min(i + 2, s.length);
                else if (s[i++] === '"') {
                    closed = true;
                    break;
                }
            }
            if (!closed)
                error(start, 'Unterminated string');
        }
        else if (c === '\\') {
            kind = 'id';
            i++;
            while (i < s.length && !/\s/.test(s[i]))
                i++;
        }
        else if (c === '`') {
            kind = 'macro';
            i++;
            while (i < s.length && /[\w$]/.test(s[i]))
                i++;
        }
        else if (/[A-Za-z_$]/.test(c)) {
            kind = 'id';
            i++;
            while (i < s.length && /[\w$]/.test(s[i]))
                i++;
        }
        else if (/[0-9]/.test(c) || (c === "'" && /[01xXzZsSbBoOdDhH]/.test(s[i + 1] ?? ''))) {
            kind = 'number';
            i++;
            while (i < s.length && /[\w'?]/.test(s[i]))
                i++;
        }
        else {
            const op = ['<<<', '>>>', '===', '!==', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '++', '--', '+=', '-=', '::', '**', '+:', '-:'].find(x => s.startsWith(x, i));
            i += op?.length ?? 1;
        }
        tokens.push({ text: s.slice(start, i), kind, start, end: i });
    }
    return { tokens, diagnostics };
}
export function split(tokens: Token[], separator = ','): Token[][] {
    const out: Token[][] = [[]];
    const stack: string[] = [];
    const closers: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
    for (const t of tokens) {
        if (t.text === separator && !stack.length) {
            out.push([]);
            continue;
        }
        if (Object.hasOwn(closers, t.text))
            stack.push(closers[t.text]);
        else if (t.text === stack.at(-1))
            stack.pop();
        out.at(-1)!.push(t);
    }
    return out;
}
export function group(tokens: Token[], start: number): {
    inner: Token[];
    next: number;
} {
    const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
    const stack = [Object.hasOwn(pairs, tokens[start]?.text) ? pairs[tokens[start].text] : undefined];
    if (!stack[0])
        throw Error('Expected delimiter');
    for (let i = start + 1; i < tokens.length; i++) {
        const x = tokens[i].text;
        if (Object.hasOwn(pairs, x))
            stack.push(pairs[x]);
        else if ([')', ']', '}'].includes(x)) {
            if (x !== stack.pop())
                throw Error('Mismatched delimiter');
            if (!stack.length)
                return { inner: tokens.slice(start + 1, i), next: i + 1 };
        }
    }
    throw Error('Unclosed delimiter');
}
export function integer(tokens: Token[], env: Map<string, number>): number | undefined {
    if (tokens.length > 512) return undefined;
    let i = 0;
    const precedence: Record<string, number> = { '||':1, '&&':2, '|':3, '^':4, '&':5, '==':6, '!=':6, '===':6, '!==':6, '<':7, '<=':7, '>':7, '>=':7, '<<':8, '>>':8, '+':9, '-':9, '*':10, '/':10, '%':10 };
    function atom(): number { const t = tokens[i++]; if (!t)
        throw Error(); if (t.text === '(') {
        const n = expr(0);
        if (tokens[i++]?.text !== ')')
            throw Error();
        return n;
    } if(t.text==='$clog2'){if(tokens[i++]?.text!=='(')throw Error();const n=expr(0);if(tokens[i++]?.text!==')'||n<0||!Number.isSafeInteger(n))throw Error();return n<=1?0:BigInt(n-1).toString(2).length;} if (t.text === '!') return Number(!atom()); if (t.text === '-' || t.text === '+')
        return (t.text === '-' ? -1 : 1) * atom(); if (env.has(t.text))
        return env.get(t.text)!; const raw = t.text.replace(/_/g, ''); if (/^-?\d+$/.test(raw)) {
        const n = Number(raw);
        if (!Number.isSafeInteger(n)) throw Error();
        return n;
    } const m = /^(?:\d+)?'([bodh])([0-9a-f]+)$/i.exec(raw); if (m) {
        const radix = ({ b: 2, o: 8, d: 10, h: 16 } as Record<string, number>)[m[1].toLowerCase()];
        if ([...m[2].toLowerCase()].every(c => parseInt(c, 16) < radix)) {
            const n = parseInt(m[2], radix), size = /^(\d+)'/.exec(raw);
            if (!Number.isSafeInteger(n) || (size && (Number(size[1]) < 1 || n >= 2 ** Number(size[1]))))
                throw Error();
            return n;
        }
    } throw Error(); }
    function expr(min: number): number { let a = atom(); while (i < tokens.length) {
        const op = tokens[i].text, p = Object.hasOwn(precedence, op) ? precedence[op] : undefined;
        if (p === undefined || p < min)
            break;
        i++;
        const b = expr(p + 1);
        switch (op) {
            case '||': a=Number(!!a||!!b); break;
            case '&&': a=Number(!!a&&!!b); break;
            case '==': case '===': a=Number(a===b); break;
            case '!=': case '!==': a=Number(a!==b); break;
            case '<': a=Number(a<b); break;
            case '<=': a=Number(a<=b); break;
            case '>': a=Number(a>b); break;
            case '>=': a=Number(a>=b); break;
            case '+':
                a += b;
                break;
            case '-':
                a -= b;
                break;
            case '*':
                a *= b;
                break;
            case '/':
                a = Math.trunc(a / b);
                break;
            case '%':
                a %= b;
                break;
            case '<<':
                if (b < 0 || b > 52 || a < 0) throw Error();
                a *= 2 ** b;
                break;
            case '>>':
                if (b < 0 || b > 52 || a < 0) throw Error();
                a = Math.floor(a / 2 ** b);
                break;
            default:
                if (a < 0 || b < 0 || a > 0x7fffffff || b > 0x7fffffff)
                    throw Error();
                a = op === '&' ? a & b : op === '|' ? a | b : a ^ b;
        }
        if (!Number.isSafeInteger(a))
            throw Error();
    } if(min===0&&tokens[i]?.text==='?'){i++;const yes=expr(0);if(tokens[i++]?.text!==':')throw Error();const no=expr(0);a=a?yes:no;} return a; }
    try {
        const n = expr(0);
        return i === tokens.length && Number.isSafeInteger(n) ? n : undefined;
    }
    catch {
        return undefined;
    }
}
