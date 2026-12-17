/** Secrets live in the macOS keychain, never in files. */

import { execFileSync } from 'node:child_process';

/** Returns the secret stored under a keychain service, or null when there is none. */
export function readSecret(service: string): string | null {
  try {
    const secret = execFileSync('security', ['find-generic-password', '-s', service, '-w'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return secret === '' ? null : secret;
  } catch {
    return null;
  }
}
