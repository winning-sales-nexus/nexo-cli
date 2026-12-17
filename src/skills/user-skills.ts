import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { SkillTarget } from './skill-targets.types.js';

/**
 * Active company and personal skills live in the user folder, never in the project:
 * in the project they would be committed and personal skills would leak into the repository.
 * Sync metadata lives in `.nexo-sync.json`, keeping `SKILL.md` pure agentskills.io format.
 */
export type UserTool = 'claude' | 'cursor' | 'codex';

export type UserSkillScope = 'company' | 'personal';

export interface UserSkillSummary {
    readonly id: string;
    readonly slug: string;
    readonly title: string;
    readonly scope: UserSkillScope;
    readonly description: string;
    readonly version: number;
}

export interface UserSkillAuxFile {
    readonly relativePath: string;
    readonly content: string | Uint8Array;
}

export interface UserSkillPackage extends UserSkillSummary {
    readonly body: string;
    readonly files: readonly UserSkillAuxFile[];
}

export interface SyncMetadata {
    readonly profile: string;
    readonly id: string;
    readonly scope: UserSkillScope;
    readonly slug: string;
    readonly version: number;
    readonly installedAt: string;
}

export const USER_TOOLS: readonly UserTool[] = ['claude', 'cursor', 'codex'];

const USER_DIRECTORIES: Readonly<Record<UserTool, readonly string[]>> = {
    claude: ['.claude', 'skills'],
    cursor: ['.cursor', 'skills'],
    codex: ['.codex', 'skills']
};

const CURSOR_READS: readonly UserTool[] = ['claude', 'codex'];

const SYNC_FILE: string = '.nexo-sync.json';
const LEGACY_MARKER: string = '.nexo-profile';

const TOOL_OF_TARGET: Readonly<Record<SkillTarget, UserTool>> = { claude: 'claude', cursor: 'cursor', agents: 'codex' };

export function homeOf(env: NodeJS.ProcessEnv): string {
    return env.HOME ?? homedir();
}

export function userSkillsDirectory(home: string, tool: UserTool): string {
    return join(home, ...USER_DIRECTORIES[tool]);
}

/**
 * The tools that receive client skills. Cursor also reads the folders of Claude Code and Codex, so whoever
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

export function folderNameOf(
    profile: string,
    skill: Pick<UserSkillSummary, 'id' | 'scope' | 'slug'>,
    disambiguate: boolean = false
): string {
    const base: string = `nexo-${slugOf(profile, 'default')}-${slugOf(skill.slug, 'skill')}`;
    return disambiguate ? `${base}-${skill.scope}-${idSuffixOf(skill.id)}` : base;
}

function oneLine(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

/** Renders a pure agentskills.io SKILL.md without injecting vendor-specific sync fields into frontmatter. */
export function userSkillFileOf(folderName: string, skill: Pick<UserSkillPackage, 'description' | 'body'>): string {
    return [
        '---',
        `name: ${folderName}`,
        `description: ${JSON.stringify(oneLine(skill.description))}`,
        '---',
        '',
        skill.body.trim(),
        ''
    ].join('\n');
}

function isSyncMetadata(parsed: unknown): parsed is SyncMetadata {
    if (typeof parsed !== 'object' || parsed === null) {
        return false;
    }
    const record: Readonly<Record<string, unknown>> = parsed as Readonly<Record<string, unknown>>;
    const stringsOk: boolean =
        typeof record.profile === 'string' &&
        typeof record.id === 'string' &&
        typeof record.slug === 'string' &&
        typeof record.installedAt === 'string';
    const scopeOk: boolean = record.scope === 'company' || record.scope === 'personal';
    return stringsOk && scopeOk && typeof record.version === 'number';
}

function readSyncMeta(folder: string): SyncMetadata | null {
    const syncPath: string = join(folder, SYNC_FILE);
    if (!existsSync(syncPath)) {
        return null;
    }
    try {
        const parsed: unknown = JSON.parse(readFileSync(syncPath, 'utf8'));
        return isSyncMetadata(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

function belongsToProfile(folder: string, profile: string): boolean {
    const meta: SyncMetadata | null = readSyncMeta(folder);
    if (meta !== null) {
        return meta.profile === profile;
    }
    const legacy: string = join(folder, LEGACY_MARKER);
    return existsSync(legacy) && readFileSync(legacy, 'utf8').trim() === profile;
}

function foldersOf(directory: string, profile: string): readonly string[] {
    if (!existsSync(directory)) {
        return [];
    }
    return readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name.startsWith('nexo-'))
        .map((entry) => join(directory, entry.name))
        .filter((folder: string) => belongsToProfile(folder, profile));
}

/** Removes what this profile left in the three user folders; product skills in the project and other profiles stay. */
export function removeUserSkills(home: string, profile: string): readonly string[] {
    const removed: string[] = USER_TOOLS.flatMap((tool: UserTool) => foldersOf(userSkillsDirectory(home, tool), profile));
    for (const folder of removed) {
        rmSync(folder, { recursive: true, force: true });
    }
    return removed;
}

export interface UserSkillsSync {
    readonly written: readonly string[];
    readonly upToDate: readonly string[];
    readonly removed: readonly string[];
}

function isCurrent(folder: string, profile: string, skill: UserSkillSummary): boolean {
    const meta: SyncMetadata | null = readSyncMeta(folder);
    if (meta === null || !existsSync(join(folder, 'SKILL.md'))) {
        return false;
    }
    return meta.profile === profile && meta.id === skill.id && meta.scope === skill.scope && meta.version === skill.version;
}

function safeTargetPath(folder: string, relativePath: string): string | null {
    const clean: string = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (clean === '' || clean === 'SKILL.md' || clean === SYNC_FILE || clean === LEGACY_MARKER || isAbsolute(clean)) {
        return null;
    }
    const root: string = resolve(folder);
    const full: string = resolve(root, clean);
    const rel: string = relative(root, full);
    return rel.startsWith('..') || isAbsolute(rel) ? null : full;
}

function writeAuxFile(folder: string, file: UserSkillAuxFile): string | null {
    const destination: string | null = safeTargetPath(folder, file.relativePath);
    if (destination === null) {
        return null;
    }
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, file.content);
    return destination;
}

function writeSkillFolder(folder: string, folderName: string, profile: string, pkg: UserSkillPackage, now: Date): readonly string[] {
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    const meta: SyncMetadata = {
        profile,
        id: pkg.id,
        scope: pkg.scope,
        slug: pkg.slug,
        version: pkg.version,
        installedAt: now.toISOString()
    };
    writeFileSync(join(folder, SYNC_FILE), `${JSON.stringify(meta, null, 2)}\n`);
    const skillMd: string = join(folder, 'SKILL.md');
    writeFileSync(skillMd, userSkillFileOf(folderName, pkg));
    const extras: string[] = [];
    for (const aux of pkg.files) {
        const saved: string | null = writeAuxFile(folder, aux);
        if (saved !== null) {
            extras.push(saved);
        }
    }
    return [skillMd, ...extras];
}

function refreshSyncTimestamp(folder: string, now: Date): void {
    const meta: SyncMetadata | null = readSyncMeta(folder);
    if (meta === null) {
        return;
    }
    writeFileSync(join(folder, SYNC_FILE), `${JSON.stringify({ ...meta, installedAt: now.toISOString() }, null, 2)}\n`);
}

interface Slot {
    readonly folder: string;
    readonly folderName: string;
    readonly skill: UserSkillSummary;
    readonly current: boolean;
}

function slugCountsOf(skills: readonly UserSkillSummary[]): ReadonlyMap<string, number> {
    const counts: Map<string, number> = new Map();
    for (const skill of skills) {
        const slug: string = slugOf(skill.slug, 'skill');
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

function slotsFor(home: string, tools: readonly UserTool[], profile: string, skills: readonly UserSkillSummary[]): readonly Slot[] {
    const counts: ReadonlyMap<string, number> = slugCountsOf(skills);
    return tools.flatMap((tool: UserTool) =>
        skills.map((skill: UserSkillSummary) => {
            const folderName: string = folderNameOf(profile, skill, (counts.get(slugOf(skill.slug, 'skill')) ?? 0) > 1);
            const folder: string = join(userSkillsDirectory(home, tool), folderName);
            return { folder, folderName, skill, current: isCurrent(folder, profile, skill) };
        })
    );
}

/**
 * Syncs the user folders with active Agent Skills from `GET /v1/agent-skills?status=active`.
 * Unchanged skills only refresh `.nexo-sync.json` (leaving `SKILL.md` untouched); new or updated skills
 * load their full package (SKILL.md + auxiliary files) on demand through `loadPackage`.
 */
export async function syncUserSkills(
    home: string,
    tools: readonly UserTool[],
    profile: string,
    skills: readonly UserSkillSummary[],
    loadPackage: (skill: UserSkillSummary) => Promise<UserSkillPackage>,
    now: Date = new Date()
): Promise<UserSkillsSync> {
    const slots: readonly Slot[] = slotsFor(home, tools, profile, skills);
    const staleIds: ReadonlySet<string> = new Set(slots.filter((slot: Slot) => !slot.current).map((slot: Slot) => slot.skill.id));
    const wanted: ReadonlySet<string> = new Set(slots.map((slot: Slot) => slot.folder));
    const removed: readonly string[] = removeUnwanted(profile, wanted, home);
    const loaded: Map<string, UserSkillPackage> = new Map();
    for (const skill of skills) {
        if (staleIds.has(skill.id)) {
            loaded.set(skill.id, await loadPackage(skill));
        }
    }
    const written: string[] = [];
    for (const slot of slots) {
        if (slot.current) {
            refreshSyncTimestamp(slot.folder, now);
            continue;
        }
        const pkg: UserSkillPackage | undefined = loaded.get(slot.skill.id);
        if (pkg !== undefined) {
            written.push(...writeSkillFolder(slot.folder, slot.folderName, profile, pkg, now));
        }
    }
    const upToDate: readonly string[] = skills.filter((skill: UserSkillSummary) => !staleIds.has(skill.id)).map((s) => s.slug);
    return { written, upToDate, removed };
}
