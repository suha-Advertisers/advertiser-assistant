import { startStatic } from '../support/static-server.mjs';
import { execFile } from 'node:child_process'; import { promisify } from 'node:util'; import path from 'node:path';
const s = await startStatic(); let code = 1;
try { const r = await promisify(execFile)('python3', [path.resolve(import.meta.dirname, 'ocr-quality.py'), s.url], { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? '/opt/pw-browsers' }, timeout: 180000 }); console.log(r.stdout); code = 0; }
catch (e) { console.log(e.stdout ?? ''); console.error((e.stderr ?? e.message).slice(-1500)); }
await s.close(); process.exit(code);
