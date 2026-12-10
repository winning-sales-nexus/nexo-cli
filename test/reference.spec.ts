import { describe, expect, it } from 'vitest';
import { cliReference } from '../scripts/command-tree.js';
import type { CliReference, CommandEntry } from '../scripts/command-tree.js';

function find(entry: CommandEntry, path: string): CommandEntry | undefined {
    if (entry.path === path) {
        return entry;
    }
    return entry.commands.map((child) => find(child, path)).find((found) => found !== undefined);
}

describe('cliReference', () => {
    it('lists every command with its arguments, options, defaults and choices, without the help command', () => {
        const reference: CliReference = cliReference();

        expect(reference.program.name).toBe('nexo');
        expect(reference.version).toMatch(/^\d+\.\d+\.\d+/);
        expect(reference.program.commands.map((command) => command.name)).toContain('login');
        expect(reference.program.commands.map((command) => command.name)).not.toContain('help');
        const login: CommandEntry | undefined = find(reference.program, 'nexo login');
        expect(login?.options.find((option) => option.flags === '--env <ambiente>')).toMatchObject({
            default: 'prod',
            choices: ['prod', 'dev']
        });
        const push: CommandEntry | undefined = find(reference.program, 'nexo connect push');
        expect(push?.arguments[0]).toMatchObject({ name: 'pasta', required: false, default: '.' });
        expect(push?.options.find((option) => option.flags === '-m, --summary <texto>')?.required).toBe(true);
        const brain: CommandEntry | undefined = find(reference.program, 'nexo brain');
        expect(brain?.commands.map((command) => command.name)).toEqual([
            'index',
            'list',
            'show',
            'notices',
            'create',
            'edit',
            'publish',
            'unpublish',
            'undo',
            'import'
        ]);
        const brainList: CommandEntry | undefined = find(reference.program, 'nexo brain list');
        expect(brainList?.options.find((option) => option.flags === '--kind <tipo>')?.choices).toEqual(['norm', 'fact', 'manner']);
        expect(find(reference.program, 'nexo knowledge')).toBeUndefined();
    });

    it('lists the Cérebro skills commands with level and status choices', () => {
        const reference: CliReference = cliReference();
        const skills: CommandEntry | undefined = find(reference.program, 'nexo skills');
        expect(skills?.commands.map((command) => command.name)).toEqual(['install', 'list', 'show', 'create', 'edit', 'remove']);
        const skillsList: CommandEntry | undefined = find(reference.program, 'nexo skills list');
        expect(skillsList?.options.find((option) => option.flags === '--level <nível>')?.choices).toEqual([
            'company',
            'area',
            'team',
            'person'
        ]);
        expect(skillsList?.options.find((option) => option.flags === '--status <situação>')?.choices).toEqual(['active', 'disabled']);
        const skillsEdit: CommandEntry | undefined = find(reference.program, 'nexo skills edit');
        expect(skillsEdit?.options.find((option) => option.flags === '--status <situação>')?.choices).toEqual(['active', 'disabled']);
    });
});
