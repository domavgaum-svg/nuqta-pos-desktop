import pino, { Logger } from 'pino';
import fs from 'node:fs';
import path from 'node:path';

export interface LoggerConfig {
  logDir?: string;
  level?: string;
}

let activeLogger: Logger | null = null;

export function initializeLogger(config?: LoggerConfig): Logger {
  const level = config?.level || process.env.LOG_LEVEL || 'info';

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
    const fileStream = fs.createWriteStream(logFilePath, { flags: 'a' });

    activeLogger = pino(
      {
        level,
        redact,
        timestamp: pino.stdTimeFunctions.isoTime,
      },
      pino.multistream([
        { stream: process.stdout },
        { stream: fileStream }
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
