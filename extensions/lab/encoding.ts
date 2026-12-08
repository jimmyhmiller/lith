// Standalone JavaScriptCore lacks the browser Encoding API used by SQLite.
import {TextEncoder,TextDecoder} from 'text-encoding';
Object.assign(globalThis,{TextEncoder,TextDecoder});
