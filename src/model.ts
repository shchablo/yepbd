export interface Source {
    uri: string;
    text: string;
}
export interface Location {
    uri: string;
    start: number;
    end: number;
}
export type Direction = 'input' | 'output' | 'inout' | 'unknown';
export interface Diagnostic {
    message: string;
    location: Location;
    severity: 'warning' | 'error' | 'info';
}
export interface Port {
    id: string;
    name: string;
    direction: Direction;
    width?: number;
    group?: string;
    interfaceType?: string;
    location: Location;
    status: 'connected' | 'open' | 'unknown' | 'constant';
    constant?: string;
    reference?: string;
    referenceOnly?: boolean;
    /** A visual whole-interface attachment, not an electrical port. */
    interfaceObject?: boolean;
    /** Presentation hint only; never an electrical direction. */
    displaySide?: 'left' | 'right' | 'bottom';
    displayReason?: string;
}
export interface Parameter {
    name: string;
    value: string;
    local?: boolean;
}
export interface Node {
    id: string;
    name: string;
    type: string;
    kind: 'instance' | 'top' | 'pl';
    unresolved?: boolean;
    interfaceInstance?: boolean;
    definition?: Location;
    parameters: Parameter[];
    ports: Port[];
    location: Location;
}
export interface Endpoint {
    node: string;
    port: string;
    role: 'driver' | 'consumer' | 'both' | 'unknown';
    range?: [
        number,
        number
    ];
}
export interface Net {
    id: string;
    name: string;
    width?: number;
    endpoints: Endpoint[];
    uncertain: boolean;
    kind?: 'reference' | 'interface';
    group?: string;
    location?: Location;
}
export interface Issue {
    name: string;
    owner: string;
    type: string;
    direction?: Direction;
    width?: number;
    status: string;
    location: Location;
    group?: string;
    interfaceType?: string;
}
export interface InterfaceAttachment {
    node: string;
    name: string;
    object?: string;
    expression?: string;
    location: Location;
    uncertain: boolean;
    owner?: boolean;
    /** Explicit static path whose target is not proven to be an interface object. */
    fallback?: { node: string; path: string; name: string; location: Location };
    /** Electrical member/placeholder ports replaced only in the visual projection. */
    ports: string[];
}
export interface Design {
    module: string;
    nodes: Node[];
    nets: Net[];
    diagnostics: Diagnostic[];
    interfaceAttachments?: InterfaceAttachment[];
    issues: Issue[];
    reliable: boolean;
    /** Some supported information may be absent or uncertain; not a complete elaboration. */
    incomplete?: boolean;
}
export interface Point {
    x: number;
    y: number;
}
export interface Layout {
    positions: Record<string, Point>;
    collapsed: Record<string, boolean>;
    /** Explicit visual overrides: true = mask, false = keep visible; missing = automatic. */
    masks: Record<string, boolean>;
    viewport?: Viewport;
}
export interface Viewport {
    x: number;
    y: number;
    zoom: number;
}
export type ToView = {type:'stale';revision:number}|{type:'backState';canBack:boolean}|{
    type: 'design';
    revision: number;
    design: Design;
    modules: string[];
    layout: Layout;
    stale: boolean;
    viewport?: Viewport;
    canBack?: boolean;
} | {
    type: 'layout';
    revision: number;
    module: string;
    layout: Layout;
    reset?: boolean;
} | {
    type: 'viewport'; viewport:Viewport; revision:number; module:string;
} | {
    type: 'reveal';
    node?: string;
    nodes?: string[];
    signal?: string;
} | {
    type: 'fit';
} | {
    type: 'status';
    message: string;
};
export type ToHost = {type:'connections';revision:number}|{
    type: 'ready';
} | {
    type: 'select';
    module: string;
} | {
    type: 'collapse';
    revision: number;
    key: string;
    collapsed: boolean;
} | {
    type: 'navigate';
    revision: number;
    definition?: boolean;
    port?: string;
    node?: string;
    signal?: string;
} | {
    type: 'viewport';
    revision:number;
    module:string;
    viewport: Viewport;
} | {
    type: 'reset'; revision:number;
} | {
    type: 'refresh';
} | {
    type: 'openChild'; revision: number; node: string;
} | {
    type: 'back' | 'undo' | 'redo'; revision:number;
} | {
    type: 'positions'; revision: number; positions: Record<string, Point>; clear?: boolean;
} | {
    type: 'masks'; revision: number; keys: string[]; masked: boolean;
} | {
    type: 'exportLayout'; revision: number; positions: Record<string, Point>;
} | {
    type: 'importLayout'; revision: number;
} | {
    type: 'export';
    revision: number;
    format: 'svg' | 'drawio';
    content: string;
};
