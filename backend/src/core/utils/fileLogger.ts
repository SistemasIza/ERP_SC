import fs from 'fs';
import path from 'path';

/**
 * Tee de consola a archivo: duplica console.log/warn/error a
 * backend/logs/backend.log con timestamp, para poder revisar los logs
 * del flujo sin depender de la terminal donde corre ts-node-dev.
 *
 * Se importa como primer módulo de api.ts para capturar todo desde el arranque.
 */

const LOG_DIR = path.join(process.cwd(), 'logs');
const LOG_FILE = path.join(LOG_DIR, 'backend.log');
const MAX_LOG_BYTES = 5 * 1024 * 1024; // rota a .old al pasar de 5 MB

try {
  fs.mkdirSync(LOG_DIR, { recursive: true });
} catch {}

const stamp = () => new Date().toISOString();

const append = (level: string, args: any[]) => {
  try {
    try {
      const stat = fs.statSync(LOG_FILE);
      if (stat.size > MAX_LOG_BYTES) {
        fs.renameSync(LOG_FILE, LOG_FILE + '.old');
      }
    } catch {}
    const line = args
      .map((a) => {
        if (a instanceof Error) return `${a.message}\n${a.stack || ''}`;
        if (typeof a === 'object') {
          try { return JSON.stringify(a); } catch { return String(a); }
        }
        return String(a);
      })
      .join(' ');
    fs.appendFileSync(LOG_FILE, `[${stamp()}] [${level}] ${line}\n`);
  } catch {}
};

const patch = (level: 'log' | 'warn' | 'error') => {
  const original = console[level].bind(console);
  console[level] = (...args: any[]) => {
    original(...args);
    append(level.toUpperCase(), args);
  };
};

patch('log');
patch('warn');
patch('error');

console.log(`[FileLogger] Logs del backend se escriben en ${LOG_FILE}`);
