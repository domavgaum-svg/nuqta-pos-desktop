import { beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const globalTestDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-vitest-global-'));

if (!process.env.POS_DATA_DIR) {
  process.env.POS_DATA_DIR = globalTestDir;
}

beforeAll(() => {
  if (!process.env.POS_DATA_DIR) {
    process.env.POS_DATA_DIR = globalTestDir;
  }
});

afterAll(() => {
  try {
    if (fs.existsSync(globalTestDir)) {
      fs.rmSync(globalTestDir, { recursive: true, force: true });
    }
  } catch {}
});
