// URI paths use '/' on every supported desktop platform. Keep this helper independent of VS Code.
function parts(relative: string): string[] | undefined {
    const segments=relative.split('/');
    return relative && !relative.startsWith('/') && segments.every(s=>s && s!=='.' && s!=='..' && !/[\\\0]/.test(s)) ? segments : undefined;
}
export function layoutPath(relativeSource:string): string | undefined {
    const segments=parts(relativeSource);
    if(!segments || !/\.sv$/i.test(segments.at(-1)!))return;
    return 'tmp/yepbd/'+relativeSource.slice(0,-3)+'.yepbd';
}
export function sourcePath(relativeLayout:string):string | undefined {
    if(!relativeLayout.startsWith('tmp/yepbd/')||!relativeLayout.endsWith('.yepbd'))return;
    const relative=relativeLayout.slice('tmp/yepbd/'.length,-'.yepbd'.length)+'.sv';
    return layoutPath(relative)===relativeLayout?relative:undefined;
}
