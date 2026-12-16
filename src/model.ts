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
    /** Presentation hint only; never an electrical direction. */
    displaySide?: 'left' | 'right';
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
    kind?: 'reference';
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
export interface Design {
    module: string;
    nodes: Node[];
    nets: Net[];
    diagnostics: Diagnostic[];
    issues: Issue[];
    reliable: boolean;
}
export interface Point {
    x: number;
    y: number;
}
export interface Layout {
    positions: Record<string, Point>;
    collapsed: Record<string, boolean>;
    routes: Record<string, Point[]>;
    masks: Record<string, boolean>;
    viewport?: Viewport;
}
export interface Metadata {
    version: 1;
    modules: Record<string, Layout>;
}
export interface Viewport {
    x: number;
    y: number;
    zoom: number;
}
export type ToView = {
    type: 'design';
    revision: number;
    design: Design;
    modules: string[];
    layout: Layout;
    dirty: boolean;
    stale: boolean;
    viewport?: Viewport;
    canBack?: boolean;
} | {
    type: 'layout';
    revision: number;
    module: string;
    layout: Layout;
    dirty: boolean;
    reset?: boolean;
} | {
    type: 'dirty'; dirty:boolean;
} | {
    type: 'reveal';
    node?: string;
    signal?: string;
} | {
    type: 'fit' | 'requestSave';
} | {
    type: 'status';
    message: string;
};
export type ToHost = {
    type: 'ready';
} | {
    type: 'select';
    module: string;
} | {
    type: 'move';
    revision: number;
    node: string;
    point: Point;
} | {
    type: 'collapse';
    revision: number;
    key: string;
    collapsed: boolean;
} | {
    type: 'route';
    revision: number;
    key: string;
    points: Point[];
} | {
    type: 'mask';
    revision: number;
    key: string;
    masked: boolean;
} | {
    type: 'navigate';
    revision: number;
    definition?: boolean;
    node?: string;
    signal?: string;
} | {
    type: 'viewport';
    revision:number;
    module:string;
    viewport: Viewport;
} | {
    type: 'save';
    revision?: number; module?: string; positions?: Record<string,Point>; viewport?:Viewport;
} | {
    type: 'reset';
} | {
    type: 'refresh';
} | {
    type: 'openChild'; revision: number; node: string;
} | {
    type: 'back' | 'undo' | 'redo';
} | {
    type: 'positions'; revision: number; positions: Record<string, Point>; clearRoutes?: boolean;
} | {
    type: 'masks'; revision: number; keys: string[]; masked: boolean;
} | {
    type: 'export'; revision: number; svg: string;
};
