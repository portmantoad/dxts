import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { cleanStaleCanaries, RunStore } from '../runners/runs.ts';
import { createServer } from './server.ts';

await cleanStaleCanaries(process.cwd());
const store = new RunStore(process.cwd());
const server = createServer(store);
const shutdown = async () => { await store.close(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.stdin.on('close', shutdown);
await server.connect(new StdioServerTransport());
