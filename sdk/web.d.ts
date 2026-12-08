import type { Json } from './dist/index.js';
export interface LithPanel { command<T extends Json = Json>(id: string, argument?: Json): Promise<T> }
declare global { var lithPanel: LithPanel }
