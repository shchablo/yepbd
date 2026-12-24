import {routeBranches} from '../geometry.js';
import type {Rect,Anchor,RouteRequest} from '../geometry.js';
self.onmessage=({data}:MessageEvent<[Rect[],Anchor[],RouteRequest[]]>)=>{
    self.postMessage(routeBranches(...data));
};
