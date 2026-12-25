import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

const root: string = mkdtempSync(join(tmpdir(), 'nexo-cli-specs-'));

afterAll(() => {
    rmSync(root, { recursive: true, force: true });
});

export function temporaryDirectory(prefix: string): string {
    return mkdtempSync(join(root, prefix));
}
