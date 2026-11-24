import {Buffer} from 'buffer';

// Solana wallet SDKs still use the Node-compatible Buffer API in browsers.
const browserGlobal = globalThis as typeof globalThis & {Buffer?: typeof Buffer};
browserGlobal.Buffer ??= Buffer;
