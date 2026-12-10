import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { SkillTarget } from './skill-targets.types.js';

/**
 * The active Cérebro skills of the company, area, team and person live in the user folder, never in the project:
 * in the project they would be committed and personal skills would leak into the repository. Each folder carries
 * the profile in its name and a marker file.
 */
export type UserTool = 'claude' | 'cursor' | 'codex';

export type UserSkillLevel = 'company' | 'area' | 'team' | 'person';

export interface UserSkill {
    readonly id: string;
    readonly name: string;
    readonly level: UserSkillLevel;
    readonly description: string;
    readonly body: string;
    readonly version: number;
}

export const USER_TOOLS: readonly UserTool[] = ['claude', 'cursor', 'codex'];

const USER_DIRECTORIES: Readonly<Record<UserTool, readonly string[]>> = {
    claude: ['.claude', 'skills'],
    cursor: ['.cursor', 'skills'],
    codex: ['.codex', 'skills']
};

const LEVEL_LABELS: Readonly<Record<UserSkillLevel, string>> = {
    company: 'empresa',
    area: 'área',
    team: 'time',
    person: 'pessoal'
};

const CURSOR_READS: readonly UserTool[] = ['claude', 'codex'];

const MARKER: string = '.nexo-profile';

const TOOL_OF_TARGET: Readonly<Record<SkillTarget, UserTool>> = { claude: 'claude', cursor: 'cursor', agents: 'codex' };

export function homeOf(env: NodeJS.ProcessEnv): string {
    return env.HOME ?? homedir();
}

export function userSkillsDirectory(home: string, tool: UserTool): string {
    return join(home, ...USER_DIRECTORIES[tool]);
}

/**
 * The tools that receive the client skills. Cursor also reads the folders of Claude Code and Codex, so whoever
 * uses Cursor with one of them gets each skill in a single folder (Claude Code when present), avoiding duplicates.
 */
export function userToolsFor(home: string, targets: readonly SkillTarget[]): readonly UserTool[] {
    const chosen: ReadonlySet<UserTool> = new Set(targets.map((target: SkillTarget) => TOOL_OF_TARGET[target]));
    if (!chosen.has('cursor')) {
        return USER_TOOLS.filter((tool: UserTool) => chosen.has(tool));
    }
    const reader: UserTool | undefined = CURSOR_READS.find(
        (tool: UserTool) => chosen.has(tool) || existsSync(dirname(userSkillsDirectory(home, tool)))
    );
    return [reader ?? 'cursor'];
}

function slugOf(text: string, fallback: string = 'skill'): string {
    const slug: string = text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return slug === '' ? fallback : slug;
}

/** Uses the random tail of the id (safe for UUIDv7, whose prefix is a timestamp), falling back to a SHA-256 prefix. */
function idSuffixOf(id: string): string {
    const tail: string = id
        .replace(/[^a-z0-9]/gi, '')
        .toLowerCase()
        .slice(-8);
    if (tail.length === 8) {
        return tail;
    }
    return createHash('sha256').update(id).digest('hex').slice(0, 8);
}

function versionTagOf(version: number): string {
    return `v${String(version)}`;
}

export function folderNameOf(profile: string, skill: Pick<UserSkill, 'id' | 'level' | 'name'>, disambiguate: boolean = false): string {
    const base: string = `nexo-${slugOf(profile, 'default')}-${slugOf(skill.name, 'skill')}`;
    return disambiguate ? `${base}-${skill.level}-${idSuffixOf(skill.id)}` : base;
}

function oneLine(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

export function userSkillFileOf(profile: string, folderName: string, skill: UserSkill, now: Date): string {
    return [
        '---',
        `name: ${folderName}`,
        `description: ${JSON.stringify(oneLine(skill.description))}`,
        'metadata:',
        `  nexo-profile: ${JSON.stringify(profile)}`,
        `  nexo-id: ${JSON.stringify(skill.id)}`,
        `  nexo-level: ${skill.level}`,
        `  nexo-level-label: ${LEVEL_LABELS[skill.level]}`,
        `  nexo-version: ${JSON.stringify(versionTagOf(skill.version))}`,
        `  nexo-installed-at: ${now.toISOString()}`,
        '---',
        '',
        skill.body.trim(),
        ''
    ].join('\n');
}

function foldersOf(directory: string, profile: string): readonly string[] {
    if (!existsSync(directory)) {
        return [];
    }
    return readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name.startsWith('nexo-'))
        .map((entry) => join(directory, entry.name))
        .filter((folder: string) => {
            const marker: string = join(folder, MARKER);
            return existsSync(marker) && readFileSync(marker, 'utf8').trim() === profile;
        });
}

/** Removes what this profile left in the three user folders; the product skills of the project and other profiles stay. */
export function removeUserSkills(home: string, profile: string): readonly string[] {
    const removed: string[] = USER_TOOLS.flatMap((tool: UserTool) => foldersOf(userSkillsDirectory(home, tool), profile));
    for (const folder of removed) {
        rmSync(folder, { recursive: true, force: true });
    }
    return removed;
}

export interface UserSkillsSync {
    /** Files written: skills that were new or whose version changed. */
    readonly written: readonly string[];
    /** Skills already in every folder at the version the API lists: not rewritten, only their date refreshed. */
    readonly upToDate: readonly string[];
    /** Folders of this profile that are no longer active in the reach (disabled, removed, or legacy index folders). */
    readonly removed: readonly string[];
}

const ID_LINE: RegExp = /^ {2}nexo-id: (.*)$/m;
const VERSION_LINE: RegExp = /^ {2}nexo-version: (.*)$/m;
const LEVEL_LINE: RegExp = /^ {2}nexo-level: (.*)$/m;
const INSTALLED_AT_LINE: RegExp = /^( {2}nexo-installed-at: ).*$/m;

function isCurrent(folder: string, profile: string, skill: UserSkill): boolean {
    const marker: string = join(folder, MARKER);
    const file: string = join(folder, 'SKILL.md');
    if (!existsSync(marker) || !existsSync(file) || readFileSync(marker, 'utf8').trim() !== profile) {
        return false;
    }
    const content: string = readFileSync(file, 'utf8');
    const id: string | undefined = ID_LINE.exec(content)?.[1];
    const version: string | undefined = VERSION_LINE.exec(content)?.[1];
    const level: string | undefined = LEVEL_LINE.exec(content)?.[1];
    return id === JSON.stringify(skill.id) && version === JSON.stringify(versionTagOf(skill.version)) && level === skill.level;
}

function writeSkill(folder: string, folderName: string, profile: string, skill: UserSkill, now: Date): string {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, MARKER), `${profile}\n`);
    const file: string = join(folder, 'SKILL.md');
    writeFileSync(file, userSkillFileOf(profile, folderName, skill, now));
    return file;
}

function refreshDate(folder: string, now: Date): void {
    const file: string = join(folder, 'SKILL.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace(INSTALLED_AT_LINE, `$1${now.toISOString()}`));
}

interface Slot {
    readonly folder: string;
    readonly folderName: string;
    readonly skill: UserSkill;
    readonly current: boolean;
}

function slugCountsOf(skills: readonly UserSkill[]): ReadonlyMap<string, number> {
    const counts: Map<string, number> = new Map();
    for (const skill of skills) {
        const slug: string = slugOf(skill.name, 'skill');
        counts.set(slug, (counts.get(slug) ?? 0) + 1);
    }
    return counts;
}

function removeUnwanted(profile: string, wanted: ReadonlySet<string>, home: string): readonly string[] {
    const removed: readonly string[] = USER_TOOLS.flatMap((tool: UserTool) => foldersOf(userSkillsDirectory(home, tool), profile)).filter(
        (folder: string) => !wanted.has(folder)
    );
    for (const folder of removed) {
        rmSync(folder, { recursive: true, force: true });
    }
    return removed;
}

/**
 * Syncs the user folders with the active Cérebro skills returned by `GET /v1/brain/skills?status=active`,
 * comparing id, level and version so unchanged skills only refresh their date, new or changed ones are written,
 * and disabled, removed or legacy folders leave the machine.
 */
export function syncUserSkills(
    home: string,
    tools: readonly UserTool[],
    profile: string,
    skills: readonly UserSkill[],
    now: Date = new Date()
): UserSkillsSync {
    const counts: ReadonlyMap<string, number> = slugCountsOf(skills);
    const slots: readonly Slot[] = tools.flatMap((tool: UserTool) =>
        skills.map((skill: UserSkill) => {
            const folderName: string = folderNameOf(profile, skill, (counts.get(slugOf(skill.name, 'skill')) ?? 0) > 1);
            const folder: string = join(userSkillsDirectory(home, tool), folderName);
            return { folder, folderName, skill, current: isCurrent(folder, profile, skill) };
        })
    );
    const staleIds: ReadonlySet<string> = new Set(slots.filter((slot: Slot) => !slot.current).map((slot: Slot) => slot.skill.id));
    const wanted: ReadonlySet<string> = new Set(slots.map((slot: Slot) => slot.folder));
    const removed: readonly string[] = removeUnwanted(profile, wanted, home);
    const written: readonly string[] = slots.flatMap((slot: Slot) => {
        if (slot.current) {
            refreshDate(slot.folder, now);
            return [];
        }
        return [writeSkill(slot.folder, slot.folderName, profile, slot.skill, now)];
    });
    const upToDate: readonly string[] = skills.filter((skill: UserSkill) => !staleIds.has(skill.id)).map((skill: UserSkill) => skill.name);
    return { written, upToDate, removed };
}
