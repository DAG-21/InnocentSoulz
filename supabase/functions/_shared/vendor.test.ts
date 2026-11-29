import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor-shared.mjs');
const run = (...args: string[]) => execFileSync('node', [script, ...args], { encoding: 'utf8', stdio: 'pipe' });

describe('vendor-shared.mjs', () => {
  it('copies packages/shared and then passes --check', () => {
    run();
    expect(run('--check')).toMatch(/up to date/);
  });
});
