// A deliberately non-shell filelist format: one path or directive per line.
export interface Filelist {
    files: string[];
    lists: string[];
    includes: string[];
    macros: Record<string, string>;
    errors: string[];
}
export function parseFilelist(text: string): Filelist { const out: Filelist = { files: [], lists: [], includes: [], macros: Object.create(null), errors: [] }; for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('//'))
        continue;
    const path = (s: string) => { const v = s.trim(); if (/^"[^"\r\n]+"$/.test(v))
        return v.slice(1, -1); if (v && !/\s/.test(v))
        return v; return undefined; };
    if (line.startsWith('+incdir+'))
        out.includes.push(...line.slice(8).split('+').filter(Boolean));
    else if (line.startsWith('+define+')) {
        for (const def of line.slice(8).split('+')) {
            const m = /^([A-Za-z_]\w*)(?:=(\d+))?$/.exec(def);
            if (m)
                out.macros[m[1]] = m[2] ?? '1';
            else
                out.errors.push(`Line ${i + 1}: unsupported define`);
        }
    }
    else if (/^-[fF]\s+/.test(line)) {
        const p = path(line.slice(2));
        if (p)
            out.lists.push(p);
        else
            out.errors.push(`Line ${i + 1}: invalid filelist path`);
    }
    else if (!line.startsWith('-') && !line.startsWith('+') && !/[`$;|<>]/.test(line)) {
        const p = path(line);
        if (p)
            out.files.push(p);
        else
            out.errors.push(`Line ${i + 1}: invalid path`);
    }
    else
        out.errors.push(`Line ${i + 1}: unsupported filelist directive`);
} return out; }
