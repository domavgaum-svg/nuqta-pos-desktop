import pino, { Logger } from 'pino';
import fs from 'node:fs';
import path from 'node:path';

export interface LoggerConfig {
  logDir?: string;
  level?: string;
  maxBytes?: number;
  maxBackups?: number;
}

let activeLogger: Logger | null = null;

function rotateLogFile(logFilePath: string, maxBackups = 3): void {
  if (!fs.existsSync(logFilePath)) return;
  
  for (let i = maxBackups - 1; i >= 1; i--) {
    const older = `${logFilePath}.${i}`;
    const newer = `${logFilePath}.${i + 1}`;
    if (fs.existsSync(older)) {
      try {
        fs.renameSync(older, newer);
      } catch {}
    }
  }

  const firstBackup = `${logFilePath}.1`;
  try {
    fs.renameSync(logFilePath, firstBackup);
  } catch {}
}

export function initializeLogger(config?: LoggerConfig): Logger {
  const level = config?.level || process.env.LOG_LEVEL || 'info';
  const maxBytes = config?.maxBytes ?? (10 * 1024 * 1024); // Default 10MB
  const maxBackups = config?.maxBackups ?? 3;

  const redact = [
    'pin',
    'password',
    'token',
    'secret',
    'authorization',
    'headers.authorization',
    'headers["x-loopback-secret"]',
    '*.pin',
    '*.password',
    '*.token',
    '*.secret'
  ];

  if (config?.logDir) {
    if (!fs.existsSync(config.logDir)) {
      fs.mkdirSync(config.logDir, { recursive: true });
    }
    const logFilePath = path.join(config.logDir, 'host.log');

    if (fs.existsSync(logFilePath)) {
      try {
        const stats = fs.statSync(logFilePath);
        if (stats.size >= maxBytes) {
          rotateLogFile(logFilePath, maxBackups);
        }
      } catch {}
    }

    if (!fs.existsSync(logFilePath)) {
      try {
        fs.writeFileSync(logFilePath, '', { flag: 'a' });
      } catch {}
    }

    const fileDest = pino.destination({ dest: logFilePath, sync: true });

    activeLogger = pino(
      {
        level,
        redact,
        timestamp: pino.stdTimeFunctions.isoTime,
      },
      pino.multistream([
        { stream: process.stdout },
        { stream: fileDest }
      ])
    );
  } else {
    activeLogger = pino({
      level,
      redact,
      timestamp: pino.stdTimeFunctions.isoTime,
    });
  }

  return activeLogger;
}

export function getLogger(): Logger {
  if (!activeLogger) {
    activeLogger = pino({
      level: process.env.LOG_LEVEL || 'info',
      timestamp: pino.stdTimeFunctions.isoTime,
    });
  }
  return activeLogger;
}
