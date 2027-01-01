import { readFileSync, writeFileSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';
import { currentSession, profileName } from '../config/session.js';
import type { Session } from '../config/session.js';
import { clientOf, printJson, printLine, printNotice, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { CliError, usageError } from '../errors.js';
import type { ApiRequest, ApiResponse, NexoClient } from '../http/nexo-client.js';
import { NexoApiError } from '../http/problem.js';
import { readTextOption } from '../input/read-input.js';
import { fetchLiveProductSkills, staleBundledSkills, staleNotice } from '../skills/bundled-freshness.js';
import { bundledSkills } from '../skills/skill-files.js';
import type { Skill } from '../skills/skill-files.js';
import { SKILL_TARGETS } from '../skills/skill-targets.types.js';
import type { SkillTarget } from '../skills/skill-targets.types.js';
import { detectedTargets, installSkills } from '../skills/targets.js';
import { homeOf, syncUserSkills, userToolsFor } from '../skills/user-skills.js';
import type {
    UserSkillAuxFile,
    UserSkillPackage,
    UserSkillScope,
    UserSkillsSync,
    UserSkillSummary,
    UserTool
} from '../skills/user-skills.js';

export type AgentSkillStatus = 'active' | 'disabled';

export interface SkillsInstallOptions extends GlobalOptions {
    readonly dir?: string;
    readonly claude?: boolean;
    readonly cursor?: boolean;
    readonly agents?: boolean;
    readonly all?: boolean;
    readonly online?: boolean;
}

export interface SkillsListOptions extends GlobalOptions {
    readonly scope?: string;
    readonly status?: string;
    readonly included?: boolean;
}

export interface SkillsShowOptions extends GlobalOptions {
    readonly export?: string;
    readonly version?: string;
}

export interface SkillsCreateOptions extends GlobalOptions {
    readonly scope?: string;
    readonly name?: string;
    readonly title?: string;
    readonly description?: string;
    readonly text?: string;
    readonly textFile?: string;
    readonly file?: string;
}

export interface SkillsEditOptions extends GlobalOptions {
    readonly title?: string;
    readonly description?: string;
    readonly text?: string;
    readonly textFile?: string;
    readonly status?: string;
    readonly expectedVersion?: string;
    readonly file?: string;
    readonly restore?: string;
}

interface AgentSkillSummaryView {
    readonly id: string;
    readonly scope: UserSkillScope;
    readonly ownerUserId: string | null;
    readonly slug: string;
    readonly title: string;
    readonly status: AgentSkillStatus;
    readonly currentVersion: number;
    readonly description: string;
    readonly hasScripts: boolean;
    readonly origin: string;
    readonly fileCount: number;
    readonly totalBytes: number;
    readonly createdAt: string;
    readonly updatedAt: string;
}

interface AgentSkillFileView {
    readonly id: string;
    readonly relativePath: string;
    readonly kind: string;
    readonly mimeType: string;
    readonly sizeBytes: number;
    readonly sha256: string;
}

interface AgentSkillVersionView {
    readonly id: string;
    readonly version: number;
    readonly description: string;
    readonly hasScripts: boolean;
    readonly origin: string;
    readonly authorUserId: string | null;
    readonly fileCount: number;
    readonly totalBytes: number;
    readonly createdAt: string;
}

interface AgentSkillDetailView extends AgentSkillSummaryView {
    readonly body: string;
    readonly files: readonly AgentSkillFileView[];
    readonly versions: readonly AgentSkillVersionView[];
}

interface IncludedSkillView {
    readonly slug: string;
    readonly title: string;
    readonly description: string;
    readonly hasScripts: boolean;
}

interface AgentSkillsListView {
    readonly skills: readonly AgentSkillSummaryView[];
    readonly included?: readonly IncludedSkillView[];
}

interface AgentSkillFileContentView {
    readonly relativePath: string;
    readonly isText: boolean;
    readonly textContent: string | null;
    readonly contentBase64: string | null;
}

interface BatchUploadView {
    readonly created: readonly AgentSkillDetailView[];
    readonly total: number;
}

const SKILLS_PATH: string = '/v1/agent-skills';

const SCOPE_LABELS: Readonly<Record<string, string>> = {
    company: 'empresa',
    personal: 'pessoal'
};

const STATUS_LABELS: Readonly<Record<string, string>> = {
    active: 'ativa',
    disabled: 'desligada'
};

const ORIGIN_LABELS: Readonly<Record<string, string>> = {
    manual: 'manual',
    upload: 'upload',
    copilot: 'Milo',
    migration: 'migração'
};

function skillPath(skillId: string): string {
    return `${SKILLS_PATH}/${encodeURIComponent(skillId)}`;
}

async function call(context: CliContext, options: GlobalOptions, request: ApiRequest): Promise<unknown> {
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

function printSkillSummary(context: CliContext, skill: AgentSkillSummaryView): void {
    const scope: string = SCOPE_LABELS[skill.scope] ?? skill.scope;
    const status: string = STATUS_LABELS[skill.status] ?? skill.status;
    const scriptsTag: string = skill.hasScripts ? ', com scripts' : '';
    printLine(
        context,
        `${skill.id}  [${scope}, ${status}, v${String(skill.currentVersion)}${scriptsTag}]  ${skill.title} (/${skill.slug})`
    );
    printLine(context, `  quando usar: ${skill.description}`);
}

function printFiles(context: CliContext, files: readonly AgentSkillFileView[]): void {
    if (files.length === 0) {
        return;
    }
    printLine(context, '');
    printLine(context, `Arquivos auxiliares (${String(files.length)}):`);
    for (const file of files) {
        printLine(context, `  ${file.relativePath}  [${file.kind}]  ${String(file.sizeBytes)} B`);
    }
}

function printVersions(context: CliContext, versions: readonly AgentSkillVersionView[]): void {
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

function printSaved(context: CliContext, options: GlobalOptions, skill: AgentSkillDetailView, done: string): void {
    if (options.json === true) {
        printJson(context, skill);
        return;
    }
    printLine(context, done);
    printSkillSummary(context, skill);
    printLine(context, '');
    printLine(context, skill.body);
}

function printIncluded(context: CliContext, items: readonly IncludedSkillView[] | undefined): void {
    if (items === undefined || items.length === 0) {
        return;
    }
    printLine(context, '');
    printLine(context, `Incluídas no Nexo (${String(items.length)}):`);
    for (const item of items) {
        printLine(context, `  /${item.slug}  ${item.title} — ${item.description}`);
    }
}

/** Lists independent Agent Skills (`GET /v1/agent-skills`). */
export async function skillsList(context: CliContext, options: SkillsListOptions): Promise<void> {
    const query: Record<string, string> = definedEntries([
        ['scope', options.scope],
        ['status', options.status],
        ['includeIncluded', options.included === true ? 'true' : 'false']
    ]) as Record<string, string>;
    const list: AgentSkillsListView = (await call(context, options, { method: 'GET', path: SKILLS_PATH, query })) as AgentSkillsListView;
    if (options.json === true) {
        printJson(context, list);
        return;
    }
    if (list.skills.length === 0 && (list.included?.length ?? 0) === 0) {
        printLine(context, 'Nenhuma skill.');
        return;
    }
    list.skills.forEach((skill: AgentSkillSummaryView) => {
        printSkillSummary(context, skill);
    });
    printIncluded(context, list.included);
}

async function exportSkillZip(context: CliContext, skillId: string, options: SkillsShowOptions, outFile: string): Promise<void> {
    const version: number | undefined = optionalPositiveIntOf(
        options.version,
        '--version <n>',
        'Veja as versões em `nexo skills show <id>`.'
    );
    const query: Record<string, string> = version === undefined ? {} : { version: String(version) };
    const bytes: Uint8Array = (await call(context, options, {
        method: 'GET',
        path: `${skillPath(skillId)}/export`,
        query,
        responseType: 'binary'
    })) as Uint8Array;
    const destination: string = resolve(outFile);
    writeFileSync(destination, bytes);
    if (options.json === true) {
        printJson(context, { exported: true, id: skillId, path: destination, bytes: bytes.byteLength });
        return;
    }
    printLine(context, `Pacote salvo em ${destination} (${String(bytes.byteLength)} bytes).`);
}

/** Reads one Agent Skill with files and version history (`GET /v1/agent-skills/:id`), or exports `.zip` with `--export`. */
export async function skillsShow(context: CliContext, skillId: string, options: SkillsShowOptions): Promise<void> {
    if (options.export !== undefined && options.export.trim() !== '') {
        await exportSkillZip(context, skillId, options, options.export);
        return;
    }
    const version: number | undefined = optionalPositiveIntOf(
        options.version,
        '--version <n>',
        'Veja as versões em `nexo skills show <id>`.'
    );
    const path: string = version === undefined ? skillPath(skillId) : `${skillPath(skillId)}/versions/${String(version)}`;
    const detail: AgentSkillDetailView = (await call(context, options, { method: 'GET', path })) as AgentSkillDetailView;
    if (options.json === true) {
        printJson(context, detail);
        return;
    }
    printSkillSummary(context, detail);
    const origin: string = ORIGIN_LABELS[detail.origin] ?? detail.origin;
    const security: string = detail.hasScripts ? 'com scripts (sandbox isolado)' : 'apenas instruções';
    printLine(context, `  origem: ${origin} | segurança: ${security}`);
    printLine(context, '');
    printLine(context, detail.body);
    printFiles(context, detail.files);
    printVersions(context, detail.versions);
}

function readPackageBlob(filePath: string): { readonly fileName: string; readonly blob: Blob } {
    const resolved: string = resolve(filePath);
    try {
        const bytes: Uint8Array<ArrayBuffer> = new Uint8Array(readFileSync(resolved));
        return { fileName: basename(resolved), blob: new Blob([bytes], { type: 'application/octet-stream' }) };
    } catch {
        throw usageError(`Não consegui ler o arquivo ${filePath}.`);
    }
}

async function createFromFile(context: CliContext, options: SkillsCreateOptions, filePath: string): Promise<void> {
    if (options.scope !== 'company' && options.scope !== 'personal') {
        throw usageError('Diga o escopo (--scope company ou --scope personal).');
    }
    const pkg: { readonly fileName: string; readonly blob: Blob } = readPackageBlob(filePath);
    const form: FormData = new FormData();
    form.append('scope', options.scope);
    form.append('files', pkg.blob, pkg.fileName);
    const response: BatchUploadView = (await call(context, options, {
        method: 'POST',
        path: `${SKILLS_PATH}/upload`,
        body: form
    })) as BatchUploadView;
    if (options.json === true) {
        printJson(context, response);
        return;
    }
    const first: AgentSkillDetailView | undefined = response.created[0];
    if (first !== undefined) {
        printSaved(context, options, first, 'Skill enviada e ativa.');
        return;
    }
    printLine(context, `${String(response.total)} skill(s) enviada(s).`);
}

function validateInlineCreate(options: SkillsCreateOptions, bodyText: string | undefined): void {
    const validScope: boolean = options.scope === 'company' || options.scope === 'personal';
    const hasFields: boolean =
        (options.name ?? '').trim() !== '' && (options.description ?? '').trim() !== '' && (bodyText ?? '').trim() !== '';
    if (!validScope || !hasFields) {
        throw usageError(
            'Informe --scope (company|personal), --name <slug>, --description e --text/--text-file, ou envie um arquivo com --file.'
        );
    }
}

/** Creates an active Agent Skill from Markdown (`POST /v1/agent-skills`) or package file (`POST /v1/agent-skills/upload`). */
export async function skillsCreate(context: CliContext, options: SkillsCreateOptions): Promise<void> {
    if (options.file !== undefined && options.file.trim() !== '') {
        await createFromFile(context, options, options.file);
        return;
    }
    const bodyText: string | undefined = await readTextOption(context.stdin, options);
    validateInlineCreate(options, bodyText);
    const body: Record<string, unknown> = definedEntries([
        ['scope', options.scope],
        ['name', options.name],
        ['title', options.title],
        ['description', options.description],
        ['body', bodyText]
    ]);
    const skill: AgentSkillDetailView = (await call(context, options, { method: 'POST', path: SKILLS_PATH, body })) as AgentSkillDetailView;
    printSaved(context, options, skill, 'Skill criada e ativa.');
}

async function editByRestore(context: CliContext, skillId: string, options: SkillsEditOptions, rawVersion: string): Promise<void> {
    const version: number | undefined = optionalPositiveIntOf(rawVersion, '--restore <n>', 'Veja as versões em `nexo skills show <id>`.');
    const restored: AgentSkillDetailView = (await call(context, options, {
        method: 'POST',
        path: `${skillPath(skillId)}/versions/${String(version)}/restore`
    })) as AgentSkillDetailView;
    printSaved(context, options, restored, `Versão v${String(version)} restaurada como v${String(restored.currentVersion)}.`);
}

async function editByUpload(
    context: CliContext,
    skillId: string,
    options: SkillsEditOptions,
    filePath: string,
    expectedVersion: number | undefined
): Promise<void> {
    const pkg: { readonly fileName: string; readonly blob: Blob } = readPackageBlob(filePath);
    const form: FormData = new FormData();
    form.append('file', pkg.blob, pkg.fileName);
    if (expectedVersion !== undefined) {
        form.append('expectedVersion', String(expectedVersion));
    }
    const updated: AgentSkillDetailView = (await call(context, options, {
        method: 'POST',
        path: `${skillPath(skillId)}/upload`,
        body: form
    })) as AgentSkillDetailView;
    printSaved(context, options, updated, `Nova versão publicada: v${String(updated.currentVersion)}.`);
}

async function patchSkillFields(
    context: CliContext,
    skillId: string,
    options: SkillsEditOptions,
    expectedVersion: number | undefined
): Promise<void> {
    const bodyText: string | undefined = await readTextOption(context.stdin, options);
    const changes: Record<string, unknown> = definedEntries([
        ['title', options.title],
        ['description', options.description],
        ['body', bodyText],
        ['status', options.status]
    ]);
    if (Object.keys(changes).length === 0) {
        throw usageError('Nenhuma mudança: informe --title, --description, --text, --text-file, --status, --file ou --restore.');
    }
    const body: Record<string, unknown> = expectedVersion === undefined ? changes : { ...changes, expectedVersion };
    const skill: AgentSkillDetailView = (await call(context, options, {
        method: 'PATCH',
        path: skillPath(skillId),
        body
    })) as AgentSkillDetailView;
    const statusSuffix: string = skill.status === 'disabled' ? ' (desligada)' : '';
    printSaved(context, options, skill, `Skill atualizada: versão ${String(skill.currentVersion)}${statusSuffix}.`);
}

/** Edits an Agent Skill (`PATCH /v1/agent-skills/:id`), uploads a new package (`--file`), or restores a version (`--restore`). */
export async function skillsEdit(context: CliContext, skillId: string, options: SkillsEditOptions): Promise<void> {
    if (options.restore !== undefined) {
        await editByRestore(context, skillId, options, options.restore);
        return;
    }
    const expectedVersion: number | undefined = optionalPositiveIntOf(
        options.expectedVersion,
        '--expected-version <n>',
        'Veja a versão atual em `nexo skills show <id>`.'
    );
    if (options.file !== undefined && options.file.trim() !== '') {
        await editByUpload(context, skillId, options, options.file, expectedVersion);
        return;
    }
    await patchSkillFields(context, skillId, options, expectedVersion);
}

/** Soft-deletes an Agent Skill (`DELETE /v1/agent-skills/:id`). */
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
    | { readonly kind: 'ok'; readonly session: Session; readonly client: NexoClient; readonly skills: readonly UserSkillSummary[] };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toUserSkillSummary(value: unknown): UserSkillSummary | null {
    if (!isRecord(value)) {
        return null;
    }
    const validScope: boolean = value.scope === 'company' || value.scope === 'personal';
    if (
        typeof value.id !== 'string' ||
        typeof value.slug !== 'string' ||
        typeof value.title !== 'string' ||
        !validScope ||
        typeof value.description !== 'string' ||
        typeof value.currentVersion !== 'number'
    ) {
        return null;
    }
    return {
        id: value.id,
        slug: value.slug,
        title: value.title,
        scope: value.scope as UserSkillScope,
        description: value.description,
        version: value.currentVersion
    };
}

function parseActiveSummaries(body: unknown): readonly UserSkillSummary[] {
    const raw: unknown = isRecord(body) ? body.skills : null;
    if (!Array.isArray(raw)) {
        throw new Error('Resposta inesperada de /v1/agent-skills.');
    }
    const summaries: UserSkillSummary[] = [];
    for (const item of raw) {
        const parsed: UserSkillSummary | null = toUserSkillSummary(item);
        if (parsed === null) {
            throw new Error('Resposta inesperada de /v1/agent-skills.');
        }
        summaries.push(parsed);
    }
    return summaries;
}

async function activeAgentSkills(context: CliContext, options: GlobalOptions): Promise<RemoteInstallState> {
    const session: Session | null = currentSession(context.store, profileName(options.profile, context.env), context.env);
    if (session === null) {
        return { kind: 'logged-out' };
    }
    try {
        const client: NexoClient = clientOf(context, session);
        const response: ApiResponse = await client.request({
            method: 'GET',
            path: SKILLS_PATH,
            query: { status: 'active', includeIncluded: 'false' }
        });
        return { kind: 'ok', session, client, skills: parseActiveSummaries(response.body) };
    } catch (error: unknown) {
        return { kind: 'failed', reason: reasonOf(error) };
    }
}

async function fetchAuxFile(client: NexoClient, skillId: string, relativePath: string): Promise<UserSkillAuxFile | null> {
    const response: ApiResponse = await client.request({
        method: 'GET',
        path: `${skillPath(skillId)}/file`,
        query: { path: relativePath }
    });
    const file: AgentSkillFileContentView = response.body as AgentSkillFileContentView;
    if (file.isText && file.textContent !== null) {
        return { relativePath: file.relativePath, content: file.textContent };
    }
    if (file.contentBase64 !== null) {
        return { relativePath: file.relativePath, content: Buffer.from(file.contentBase64, 'base64') };
    }
    return null;
}

async function loadSkillPackage(client: NexoClient, skill: UserSkillSummary): Promise<UserSkillPackage> {
    const detailResponse: ApiResponse = await client.request({ method: 'GET', path: skillPath(skill.id) });
    const detail: AgentSkillDetailView = detailResponse.body as AgentSkillDetailView;
    const auxFiles: UserSkillAuxFile[] = [];
    for (const file of detail.files) {
        const fetched: UserSkillAuxFile | null = await fetchAuxFile(client, skill.id, file.relativePath);
        if (fetched !== null) {
            auxFiles.push(fetched);
        }
    }
    return { ...skill, body: detail.body, files: auxFiles };
}

interface ClientInstall {
    readonly tools: readonly UserTool[];
    readonly skills: readonly string[];
    readonly sync: UserSkillsSync;
}

async function installClientSkills(
    context: CliContext,
    state: RemoteInstallState,
    targets: readonly SkillTarget[]
): Promise<ClientInstall | null> {
    if (state.kind !== 'ok') {
        return null;
    }
    const home: string = homeOf(context.env);
    const tools: readonly UserTool[] = userToolsFor(home, targets);
    const sync: UserSkillsSync = await syncUserSkills(
        home,
        tools,
        state.session.profile,
        state.skills,
        (skill: UserSkillSummary) => loadSkillPackage(state.client, skill),
        new Date()
    );
    return { tools, skills: state.skills.map((skill: UserSkillSummary) => skill.slug), sync };
}

function clientSummary(client: ClientInstall): string {
    const { written, upToDate, removed } = client.sync;
    const parts: readonly string[] = [
        `${String(client.skills.length - upToDate.length)} novas ou atualizadas`,
        `${String(upToDate.length)} já em dia`,
        `${String(removed.length)} removidas`
    ];
    const unchanged: string = written.length === 0 && removed.length === 0 ? ' Nada mudou desde o último install.' : '';
    return `${String(client.skills.length)} skills da empresa e pessoais na sua pasta (${client.tools.join(', ')}), fora do projeto: ${parts.join(', ')}.${unchanged}`;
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
            'Sem login: só as skills de produto, que vêm com a CLI. Rode `nexo login` para sincronizar também suas skills da empresa e pessoais.'
        );
    }
    if (state.kind === 'failed') {
        printNotice(context, `Não consegui ler as skills em /v1/agent-skills (${state.reason}). Ficam as de produto, que vêm com a CLI.`);
    }
}

async function staleSkillsNotice(context: CliContext): Promise<void> {
    const stale: readonly string[] | null = await staleBundledSkills(context.fetchFn);
    if (stale !== null && stale.length > 0) {
        printNotice(context, staleNotice(stale));
    }
}

async function productSkillsFor(context: CliContext, options: SkillsInstallOptions): Promise<readonly Skill[]> {
    if (options.online !== true) {
        return bundledSkills();
    }
    const live: readonly Skill[] | null = await fetchLiveProductSkills(context.fetchFn);
    if (live !== null) {
        return live;
    }
    printNotice(context, 'Não consegui baixar as skills ao vivo em /docs/skills/; usando as skills embutidas nesta versão da CLI.');
    return bundledSkills();
}

/** Installs product skills in the project (bundled or live via `--online`) and active Agent Skills in the user folder. */
export async function skillsInstall(context: CliContext, options: SkillsInstallOptions): Promise<void> {
    const directory: string = resolve(options.dir ?? '.');
    const skills: readonly Skill[] = await productSkillsFor(context, options);
    const targets: readonly SkillTarget[] = chosenTargets(options, directory);
    const written: readonly string[] = targets.flatMap((target: SkillTarget) => installSkills(directory, target, skills));
    const state: RemoteInstallState = await activeAgentSkills(context, options);
    const client: ClientInstall | null = await installClientSkills(context, state, targets);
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
    if (options.online !== true) {
        await staleSkillsNotice(context);
    }
}
