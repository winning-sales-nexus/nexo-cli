import { relative, resolve } from 'node:path';
import { currentSession, profileName } from '../config/session.js';
import type { Session } from '../config/session.js';
import { clientOf, printJson, printLine, printNotice, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { CliError, usageError } from '../errors.js';
import type { ApiResponse, HttpMethod } from '../http/nexo-client.js';
import { NexoApiError } from '../http/problem.js';
import { readTextOption } from '../input/read-input.js';
import { staleBundledSkills, staleNotice } from '../skills/bundled-freshness.js';
import { bundledSkills } from '../skills/skill-files.js';
import type { Skill } from '../skills/skill-files.js';
import { SKILL_TARGETS } from '../skills/skill-targets.types.js';
import type { SkillTarget } from '../skills/skill-targets.types.js';
import { detectedTargets, installSkills } from '../skills/targets.js';
import { homeOf, syncUserSkills, userToolsFor } from '../skills/user-skills.js';
import type { UserSkill, UserSkillsSync, UserTool } from '../skills/user-skills.js';

export type BrainSkillLevel = 'company' | 'area' | 'team' | 'person';
export type BrainSkillStatus = 'active' | 'disabled';

export interface SkillsInstallOptions extends GlobalOptions {
    readonly dir?: string;
    readonly claude?: boolean;
    readonly cursor?: boolean;
    readonly agents?: boolean;
    readonly all?: boolean;
}

export interface SkillsListOptions extends GlobalOptions {
    readonly level?: string;
    readonly scope?: string;
    readonly status?: string;
}

export interface SkillsCreateOptions extends GlobalOptions {
    readonly level?: string;
    readonly scope?: string;
    readonly name?: string;
    readonly description?: string;
    readonly text?: string;
    readonly textFile?: string;
}

export interface SkillsEditOptions extends GlobalOptions {
    readonly name?: string;
    readonly description?: string;
    readonly text?: string;
    readonly textFile?: string;
    readonly status?: string;
    readonly expectedVersion?: string;
}

interface BrainSkillView {
    readonly id: string;
    readonly level: BrainSkillLevel;
    readonly scopeId: string;
    readonly name: string;
    readonly status: BrainSkillStatus;
    readonly version: number;
    readonly description: string;
    readonly body: string;
    readonly origin: string;
    readonly authorId: string | null;
    readonly normConflictNotice: string | null;
    readonly normConflictCheckedAt: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
}

interface BrainSkillVersionView {
    readonly id: string;
    readonly version: number;
    readonly description: string;
    readonly body: string;
    readonly origin: string;
    readonly authorId: string | null;
    readonly createdAt: string;
}

interface BrainSkillDetailView extends BrainSkillView {
    readonly versions: readonly BrainSkillVersionView[];
}

interface BrainSkillsListView {
    readonly skills: readonly BrainSkillView[];
    readonly total: number;
}

interface SkillRequest {
    readonly method: HttpMethod;
    readonly path: string;
    readonly query?: Readonly<Record<string, string>>;
    readonly body?: unknown;
}

const SKILLS_PATH: string = '/v1/brain/skills';

const LEVEL_LABELS: Readonly<Record<string, string>> = {
    company: 'empresa',
    area: 'área',
    team: 'time',
    person: 'pessoal'
};

const STATUS_LABELS: Readonly<Record<string, string>> = {
    active: 'ativa',
    disabled: 'desligada'
};

const ORIGIN_LABELS: Readonly<Record<string, string>> = {
    manual: 'manual',
    upload: 'upload',
    copilot: 'copiloto',
    migration: 'migração'
};

function skillPath(skillId: string): string {
    return `${SKILLS_PATH}/${encodeURIComponent(skillId)}`;
}

async function call(context: CliContext, options: GlobalOptions, request: SkillRequest): Promise<unknown> {
    const response: ApiResponse = await clientOf(context, sessionOf(context, options)).request(request);
    return response.body;
}

function definedEntries(pairs: readonly (readonly [string, unknown])[]): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of pairs) {
        if (value !== undefined) {
            result[key] = value;
        }
    }
    return result;
}

function optionalPositiveIntOf(raw: string | undefined, flag: string, hint: string): number | undefined {
    if (raw === undefined) {
        return undefined;
    }
    const parsed: number = Number(raw);
    if (raw.trim() === '' || !Number.isInteger(parsed) || parsed < 1) {
        throw usageError(`${flag} pede um número inteiro a partir de 1 (recebi "${raw}").`, hint);
    }
    return parsed;
}

function printSkillSummary(context: CliContext, skill: BrainSkillView): void {
    const level: string = LEVEL_LABELS[skill.level] ?? skill.level;
    const status: string = STATUS_LABELS[skill.status] ?? skill.status;
    printLine(context, `${skill.id}  [${level}, ${status}, v${String(skill.version)}]  ${skill.name}`);
    printLine(context, `  quando usar: ${skill.description}`);
    if (skill.normConflictNotice !== null) {
        printLine(context, `  aviso de conflito: ${skill.normConflictNotice}`);
    }
}

function printVersions(context: CliContext, versions: readonly BrainSkillVersionView[]): void {
    if (versions.length === 0) {
        return;
    }
    printLine(context, '');
    printLine(context, `Histórico (${String(versions.length)}):`);
    for (const version of versions) {
        const origin: string = ORIGIN_LABELS[version.origin] ?? version.origin;
        printLine(context, `  v${String(version.version)}  [${origin}]  ${version.createdAt}  — ${version.description}`);
    }
}

function printSaved(context: CliContext, options: GlobalOptions, skill: BrainSkillView, done: string): void {
    if (options.json === true) {
        printJson(context, skill);
        return;
    }
    printLine(context, done);
    printSkillSummary(context, skill);
    printLine(context, '');
    printLine(context, skill.body);
}

/** Lists Cérebro skills in the actor's reach, including disabled ones unless filtered (`GET /v1/brain/skills`). */
export async function skillsList(context: CliContext, options: SkillsListOptions): Promise<void> {
    const query: Record<string, string> = definedEntries([
        ['level', options.level],
        ['scopeId', options.scope],
        ['status', options.status]
    ]) as Record<string, string>;
    const list: BrainSkillsListView = (await call(context, options, { method: 'GET', path: SKILLS_PATH, query })) as BrainSkillsListView;
    if (options.json === true) {
        printJson(context, list);
        return;
    }
    if (list.skills.length === 0) {
        printLine(context, 'Nenhuma skill.');
        return;
    }
    list.skills.forEach((skill: BrainSkillView) => {
        printSkillSummary(context, skill);
    });
}

/** Reads one Cérebro skill with its body and version history (`GET /v1/brain/skills/:id`). */
export async function skillsShow(context: CliContext, skillId: string, options: GlobalOptions): Promise<void> {
    const detail: BrainSkillDetailView = (await call(context, options, {
        method: 'GET',
        path: skillPath(skillId)
    })) as BrainSkillDetailView;
    if (options.json === true) {
        printJson(context, detail);
        return;
    }
    printSkillSummary(context, detail);
    const origin: string = ORIGIN_LABELS[detail.origin] ?? detail.origin;
    printLine(context, `  escopo: ${detail.scopeId} | origem: ${origin}`);
    printLine(context, '');
    printLine(context, detail.body);
    printVersions(context, detail.versions);
}

/** Creates an active Cérebro skill with immediate effect (`POST /v1/brain/skills`). */
export async function skillsCreate(context: CliContext, options: SkillsCreateOptions): Promise<void> {
    const bodyText: string | undefined = await readTextOption(context.stdin, options);
    const missing: boolean =
        options.level === undefined ||
        options.name === undefined ||
        options.name.trim() === '' ||
        options.description === undefined ||
        options.description.trim() === '' ||
        bodyText === undefined ||
        bodyText.trim() === '';
    if (missing) {
        throw usageError('Diga a camada (--level), o nome (--name), quando usar (--description) e o corpo (--text ou --text-file).');
    }
    const body: Record<string, unknown> = definedEntries([
        ['level', options.level],
        ['scopeId', options.scope],
        ['name', options.name],
        ['description', options.description],
        ['body', bodyText]
    ]);
    const skill: BrainSkillView = (await call(context, options, { method: 'POST', path: SKILLS_PATH, body })) as BrainSkillView;
    printSaved(context, options, skill, 'Skill criada e ativa.');
}

/** Edits a Cérebro skill and/or toggles its active/disabled status (`PATCH /v1/brain/skills/:id`). */
export async function skillsEdit(context: CliContext, skillId: string, options: SkillsEditOptions): Promise<void> {
    const expectedVersion: number | undefined = optionalPositiveIntOf(
        options.expectedVersion,
        '--expected-version <n>',
        'Veja a versão atual em `nexo skills show <id>`.'
    );
    const bodyText: string | undefined = await readTextOption(context.stdin, options);
    const changes: Record<string, unknown> = definedEntries([
        ['name', options.name],
        ['description', options.description],
        ['body', bodyText],
        ['status', options.status]
    ]);
    if (Object.keys(changes).length === 0) {
        throw usageError('Nenhuma mudança: informe --name, --description, --text, --text-file ou --status.');
    }
    const body: Record<string, unknown> = expectedVersion === undefined ? changes : { ...changes, expectedVersion };
    const skill: BrainSkillView = (await call(context, options, { method: 'PATCH', path: skillPath(skillId), body })) as BrainSkillView;
    const statusSuffix: string = skill.status === 'disabled' ? ' (desligada)' : '';
    printSaved(context, options, skill, `Skill atualizada: versão ${String(skill.version)}${statusSuffix}.`);
}

/** Soft-deletes a Cérebro skill (`DELETE /v1/brain/skills/:id`). */
export async function skillsRemove(context: CliContext, skillId: string, options: GlobalOptions): Promise<void> {
    await call(context, options, { method: 'DELETE', path: skillPath(skillId) });
    if (options.json === true) {
        printJson(context, { removed: true, id: skillId });
        return;
    }
    printLine(context, 'Skill removida.');
}

function chosenTargets(options: SkillsInstallOptions, directory: string): readonly SkillTarget[] {
    if (options.all === true) {
        return SKILL_TARGETS;
    }
    const chosen: readonly SkillTarget[] = SKILL_TARGETS.filter((target: SkillTarget) => options[target] === true);
    if (chosen.length > 0) {
        return chosen;
    }
    const detected: readonly SkillTarget[] = detectedTargets(directory);
    if (detected.length === 0) {
        throw usageError(
            'Não achei Claude Code, Cursor nem AGENTS.md neste projeto.',
            'Escolha: --claude, --cursor, --agents (Codex e outros) ou --all.'
        );
    }
    return detected;
}

function reasonOf(error: unknown): string {
    if (error instanceof NexoApiError || error instanceof CliError || error instanceof Error) {
        return error.message;
    }
    return String(error);
}

type RemoteInstallState =
    | { readonly kind: 'logged-out' }
    | { readonly kind: 'failed'; readonly reason: string }
    | { readonly kind: 'ok'; readonly session: Session; readonly skills: readonly UserSkill[] };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUserSkill(value: unknown): value is UserSkill {
    if (!isRecord(value)) {
        return false;
    }
    const validLevel: boolean = value.level === 'company' || value.level === 'area' || value.level === 'team' || value.level === 'person';
    return (
        typeof value.id === 'string' &&
        typeof value.name === 'string' &&
        validLevel &&
        typeof value.description === 'string' &&
        typeof value.body === 'string' &&
        typeof value.version === 'number'
    );
}

async function activeBrainSkills(context: CliContext, options: GlobalOptions): Promise<RemoteInstallState> {
    const session: Session | null = currentSession(context.store, profileName(options.profile, context.env), context.env);
    if (session === null) {
        return { kind: 'logged-out' };
    }
    try {
        const response: ApiResponse = await clientOf(context, session).request({
            method: 'GET',
            path: SKILLS_PATH,
            query: { status: 'active' }
        });
        const list: unknown = isRecord(response.body) ? response.body.skills : null;
        if (!Array.isArray(list) || !(list as readonly unknown[]).every(isUserSkill)) {
            throw new Error('Resposta inesperada de /v1/brain/skills.');
        }
        return { kind: 'ok', session, skills: list as readonly UserSkill[] };
    } catch (error: unknown) {
        return { kind: 'failed', reason: reasonOf(error) };
    }
}

interface ClientInstall {
    readonly tools: readonly UserTool[];
    readonly skills: readonly string[];
    readonly sync: UserSkillsSync;
}

function installClientSkills(context: CliContext, state: RemoteInstallState, targets: readonly SkillTarget[]): ClientInstall | null {
    if (state.kind !== 'ok') {
        return null;
    }
    const home: string = homeOf(context.env);
    const tools: readonly UserTool[] = userToolsFor(home, targets);
    const sync: UserSkillsSync = syncUserSkills(home, tools, state.session.profile, state.skills, new Date());
    return { tools, skills: state.skills.map((skill: UserSkill) => skill.name), sync };
}

function clientSummary(client: ClientInstall): string {
    const { written, upToDate, removed } = client.sync;
    const parts: readonly string[] = [
        `${String(client.skills.length - upToDate.length)} novas ou atualizadas`,
        `${String(upToDate.length)} já em dia`,
        `${String(removed.length)} removidas`
    ];
    const unchanged: string = written.length === 0 && removed.length === 0 ? ' Nada mudou desde o último install.' : '';
    return `${String(client.skills.length)} skills do Cérebro na sua pasta (${client.tools.join(', ')}), fora do projeto: ${parts.join(', ')}.${unchanged}`;
}

function clientJson(client: ClientInstall | null): Readonly<Record<string, readonly string[]>> {
    return {
        clientSkills: client === null ? [] : client.skills,
        clientTools: client === null ? [] : client.tools,
        clientFiles: client === null ? [] : client.sync.written,
        clientUpToDate: client === null ? [] : client.sync.upToDate,
        clientRemoved: client === null ? [] : client.sync.removed
    };
}

function remoteNotice(context: CliContext, state: RemoteInstallState): void {
    if (state.kind === 'logged-out') {
        printNotice(
            context,
            'Sem login: só as skills de produto, que vêm com a CLI. Rode `nexo login` para ter também as do Cérebro (empresa, área, time e pessoais).'
        );
    }
    if (state.kind === 'failed') {
        printNotice(context, `Não consegui ler as skills do Cérebro (${state.reason}). Ficam as de produto, que vêm com a CLI.`);
    }
}

async function staleSkillsNotice(context: CliContext): Promise<void> {
    const stale: readonly string[] | null = await staleBundledSkills(context.fetchFn);
    if (stale !== null && stale.length > 0) {
        printNotice(context, staleNotice(stale));
    }
}

/** Installs bundled product skills in the project and active Cérebro skills (`GET /v1/brain/skills?status=active`) in the user folder. */
export async function skillsInstall(context: CliContext, options: SkillsInstallOptions): Promise<void> {
    const directory: string = resolve(options.dir ?? '.');
    const skills: readonly Skill[] = bundledSkills();
    const targets: readonly SkillTarget[] = chosenTargets(options, directory);
    const written: readonly string[] = targets.flatMap((target: SkillTarget) => installSkills(directory, target, skills));
    const state: RemoteInstallState = await activeBrainSkills(context, options);
    const client: ClientInstall | null = installClientSkills(context, state, targets);
    if (options.json === true) {
        printJson(context, {
            directory,
            targets,
            skills: skills.map((skill: Skill) => skill.name),
            files: written,
            ...clientJson(client)
        });
        return;
    }
    for (const file of written) {
        printLine(context, `  ${relative(directory, file)}`);
    }
    printLine(context, `${String(skills.length)} skills do Nexo em ${targets.join(', ')}. Rode de novo depois de atualizar a CLI.`);
    if (client !== null) {
        printLine(context, clientSummary(client));
    }
    remoteNotice(context, state);
    await staleSkillsNotice(context);
}
