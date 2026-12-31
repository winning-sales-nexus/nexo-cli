import { describe, expect, it } from 'vitest';
import { commandTree } from '../scripts/command-tree.js';
import type { CommandEntry } from '../scripts/command-tree.js';
import { CredentialsStore } from '../src/config/credentials-store.js';
import { buildProgram } from '../src/program.js';
import { COMMAND_TOOLS, TOOL_KEYS } from '../src/tools/tool-manifest.js';
import { PassThrough, Readable } from 'node:stream';

/** Grupos que também são comandos (têm ação própria além dos subcomandos). */
const GROUPS_WITH_ACTION: readonly string[] = [
    'nexo documents templates',
    'nexo connect',
    'nexo erp',
    'nexo connect build',
    'nexo connect quarantine',
    'nexo connect writes',
    'nexo connect agents',
    'nexo connect hosts',
    'nexo connect webhook',
    'nexo connect oauth',
    'nexo connect email'
];

function invocable(entry: CommandEntry): string[] {
    const own: string[] = entry.commands.length === 0 || GROUPS_WITH_ACTION.includes(entry.path) ? [entry.path] : [];
    return [...own, ...entry.commands.flatMap(invocable)];
}

const tree: CommandEntry = commandTree(
    buildProgram({
        store: new CredentialsStore('/nonexistent'),
        env: {},
        stdin: Readable.from(['']),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        fetchFn: () => Promise.reject(new Error('offline')),
        openUrl: () => Promise.resolve(false)
    })
);

describe('COMMAND_TOOLS', () => {
    it('declares a key or a reason to have none for every invocable command', () => {
        const missing: string[] = invocable(tree).filter((path) => COMMAND_TOOLS[path] === undefined);

        expect(missing).toEqual([]);
    });

    it('maps webhook deliveries to its own tool key, known to the mirror', () => {
        expect(COMMAND_TOOLS['nexo connect webhook deliveries']).toEqual({ key: 'connector_webhook_deliveries' });
        expect(TOOL_KEYS).toContain('connector_webhook_deliveries');
    });

    it('has no entry for a command that no longer exists', () => {
        const paths: Set<string> = new Set(invocable(tree));

        expect(Object.keys(COMMAND_TOOLS).filter((path) => !paths.has(path))).toEqual([]);
    });

    it('maps the Cérebro skills commands to brain_skills, known to the mirror', () => {
        for (const path of ['nexo skills list', 'nexo skills show', 'nexo skills create', 'nexo skills edit', 'nexo skills remove']) {
            expect(COMMAND_TOOLS[path], path).toEqual({ key: 'brain_skills' });
        }
        expect(TOOL_KEYS).toContain('brain_skills');
    });

    it('maps the Cérebro read and write commands to brain_read and brain_claim_change', () => {
        for (const path of ['nexo brain index', 'nexo brain list', 'nexo brain show', 'nexo brain notices']) {
            expect(COMMAND_TOOLS[path], path).toEqual({ key: 'brain_read' });
        }
        for (const path of ['nexo brain create', 'nexo brain edit', 'nexo brain publish', 'nexo brain unpublish', 'nexo brain undo']) {
            expect(COMMAND_TOOLS[path], path).toEqual({ key: 'brain_claim_change' });
        }
        expect(TOOL_KEYS).toContain('brain_read');
        expect(TOOL_KEYS).toContain('brain_claim_change');
    });

    it('maps template previews to automations', () => {
        expect(COMMAND_TOOLS['nexo templates preview']).toEqual({ key: 'automations' });
    });

    it('maps previews and restored drafts to the app tools', () => {
        expect(COMMAND_TOOLS['nexo apps open']).toEqual({ key: ['app_list', 'app_get'] });
        expect(COMMAND_TOOLS['nexo apps push']).toEqual({ key: 'app_version_write' });
    });

    it('maps deleting an app to app_update, which deletes with apagar, as unpublishing does with despublicar', () => {
        expect(COMMAND_TOOLS['nexo apps delete']).toEqual({ key: 'app_update' });
        expect(COMMAND_TOOLS['nexo apps unpublish']).toEqual({ key: 'app_update' });
    });

    it('covers the 144 commands and only uses known keys or a non-empty reason', () => {
        expect(Object.keys(COMMAND_TOOLS)).toHaveLength(144);
        const known: ReadonlySet<string> = new Set(TOOL_KEYS);
        for (const [path, declaration] of Object.entries(COMMAND_TOOLS)) {
            if ('none' in declaration) {
                expect(declaration.none.trim(), path).not.toBe('');
                continue;
            }
            const keys: readonly string[] = Array.isArray(declaration.key) ? declaration.key : [declaration.key];
            expect(keys.length, path).toBeGreaterThan(0);
            expect(
                keys.filter((key) => !known.has(key)),
                path
            ).toEqual([]);
        }
    });
});
