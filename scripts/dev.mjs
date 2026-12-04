import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const children = [];

function spawnManaged(cmd, args, opts = {}) {
  const child = spawn(cmd, args, { stdio: 'inherit', ...opts });
  children.push(child);
  return child;
}

const winPy = path.resolve('face_service/.venv/Scripts/python.exe');
const posixPy = path.resolve('face_service/.venv/bin/python');
const pyExe = fs.existsSync(winPy) ? winPy : fs.existsSync(posixPy) ? posixPy : null;

if (pyExe) {
  spawnManaged(pyExe, ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', '8100'], {
    cwd: path.resolve('face_service'),
  });
} else {
  console.warn('[flowget-dev] Python .venv not found; face search endpoints will report unavailable.');
}

const nodeProc = spawnManaged(process.execPath, ['--watch', 'src/server.ts'], {
  cwd: process.cwd(),
});

const viteBin = path.resolve('node_modules/vite/bin/vite.js');
if (fs.existsSync(viteBin)) {
  spawnManaged(process.execPath, [viteBin], { cwd: process.cwd() });
}

console.log('\n[flowget-dev] Website & Studio (Vite): http://localhost:5173');
console.log('[flowget-dev] Backend API:            http://localhost:' + (process.env.PORT || '3000') + '/api/v1\n');

function shutdown() {
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
nodeProc.on('exit', (code) => process.exit(code ?? 0));
