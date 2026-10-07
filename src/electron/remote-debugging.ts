/**
 * Remote debugging security guard for Electron main process.
 *
 * Rules:
 * - Remote debugging (--remote-debugging-port) must NEVER be enabled in production or packaged builds.
 * - If E2E testing needs it in development/testing, it can only be enabled via an explicit
 *   test-only environment variable (POS_TEST_REMOTE_DEBUG=1 or POS_ALLOW_REMOTE_DEBUG=1).
 * - That environment variable must be strictly ignored when packaged or in NODE_ENV=production.
 */

export interface CommandLineLike {
  appendSwitch(switchName: string, value?: string): void;
}

export function configureRemoteDebugging(
  commandLine: CommandLineLike,
  isPackaged: boolean,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  // Strictly forbidden in packaged builds or production environments
  if (isPackaged || env.NODE_ENV === 'production') {
    return false;
  }

  // Allowed only via explicit test-only environment flag
  if (env.POS_TEST_REMOTE_DEBUG === '1' || env.POS_ALLOW_REMOTE_DEBUG === '1') {
    const port = env.POS_REMOTE_DEBUG_PORT || '9222';
    commandLine.appendSwitch('remote-debugging-port', port);
    return true;
  }

  return false;
}
