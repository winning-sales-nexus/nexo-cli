import type { Dirent } from 'node:fs';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { clientOf, printJson, printLine, printNotice, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { CliError, usageError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import { NexoApiError } from '../http/problem.js';
import type { ApiResponse, HttpMethod } from '../http/nexo-client.js';
import { ask, isInteractive } from '../input/ask.js';
import { confirmed } from '../input/confirm.js';

export interface ImportOptions extends GlobalOptions {
    readonly scope?: string;
    readonly area?: string;
    readonly external?: boolean;
    readonly topic?: readonly string[];
    readonly yes?: boolean;
}

const MATERIALS_PATH: string = '/v1/knowledge/materials';
const MAX_FILES: number = 50;
const MAX_FILE_BYTES: number = 25 * 1024 * 1024;
const MAX_RATE_WAITS: number = 10;
const MAX_RATE_WAIT_SECONDS: number = 60;

const FORMATS: ReadonlySet<string> = new Set(['pdf', 'docx', 'pptx', 'xlsx', 'md', 'markdown', 'txt']);
const SKILL_FILE: RegExp = /^skill\.(md|markdown|txt)$/i;
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(['node_modules']);
const DUPLICATE_MATERIAL: string = 'knowledge.duplicate_material';
const RATE_LIMITED: string = 'public_api.rate_limited';
const FILE_REFUSALS: ReadonlySet<number> = new Set([409, 422]);
const NOT_ROLE_REFUSALS: readonly string[] = ['insufficient_scope', 'product_not_contracted', 'blocked_during_platform_visit'];

type ImportLevel = 'company' | 'area';
type Outcome = 'entered' | 'already_there' | 'left_out';

const OUTCOME_LABELS: Readonly<Record<Outcome, string>> = { entered: 'entrou', already_there: 'já estava', left_out: 'ficou de fora' };
const AUDIENCE_LABELS: Readonly<Record<string, string>> = { internal: 'interno', external: 'para clientes' };

interface LocalFile {
    readonly fileName: string;
    readonly path: string;
    readonly sizeInBytes: number;
}

interface IgnoredFile {
    readonly fileName: string;
    readonly reason: string;
}

interface Scanned {
    readonly files: readonly LocalFile[];
    readonly ignored: readonly IgnoredFile[];
}

interface Walked {
    readonly paths: readonly string[];
    readonly ignored: readonly IgnoredFile[];
}

interface Target {
    readonly level: ImportLevel;
    readonly scopeId?: string;
    readonly scopeName?: string;
}

interface AreaChoice {
    readonly id: string;
    readonly name?: string;
}

interface AreaList {
    readonly areas: readonly { readonly id: string; readonly name: string }[];
}

interface Material {
    readonly id: string;
    readonly audience: string;
}

interface UploadTicket {
    readonly material: { readonly id: string };
    readonly versionId: string;
    readonly upload: { readonly url: string; readonly headers: { readonly 'Content-Type': string } };
}

interface FileResult {
    readonly fileName: string;
    readonly outcome: Outcome;
    readonly material?: Material;
    readonly reason?: string;
}

interface Call {
    readonly method: HttpMethod;
    readonly path: string;
    readonly body?: unknown;
}

function extensionOf(name: string): string {
    const dot: number = name.lastIndexOf('.');
    return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
}

function classify(root: string, path: string, name: string): LocalFile | IgnoredFile {
    const fileName: string = relative(root, path).split(sep).join('/');
    const sizeInBytes: number = statSync(path).size;
    if (!FORMATS.has(extensionOf(name))) {
        return { fileName, reason: 'formato que o Nexo não lê' };
    }
    if (SKILL_FILE.test(name)) {
        return { fileName, reason: 'skill: o import leva só documentos; crie a skill com `nexo brain create`' };
    }
    if (sizeInBytes === 0) {
        return { fileName, reason: 'arquivo vazio' };
    }
    if (sizeInBytes > MAX_FILE_BYTES) {
        return { fileName, reason: 'acima de 25 MB' };
    }
    return { fileName, path, sizeInBytes };
}

function ignoredReason(entry: Dirent): string | null {
    if (entry.isSymbolicLink()) {
        return 'link simbólico';
    }
    if (entry.name.startsWith('.')) {
        return 'oculto';
    }
    return SKIPPED_DIRECTORIES.has(entry.name) ? 'pasta de dependências' : null;
}

function walk(root: string, directory: string): Walked {
    const paths: string[] = [];
    const ignored: IgnoredFile[] = [];
    const entries: Dirent[] = readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
        const path: string = join(directory, entry.name);
        const reason: string | null = ignoredReason(entry);
        if (reason !== null) {
            ignored.push({ fileName: relative(root, path).split(sep).join('/'), reason });
            continue;
        }
        if (entry.isDirectory()) {
            const inner: Walked = walk(root, path);
            paths.push(...inner.paths);
            ignored.push(...inner.ignored);
            continue;
        }
        if (entry.isFile()) {
            paths.push(path);
        }
    }
    return { paths, ignored };
}

function scan(root: string): Scanned {
    const walked: Walked = walk(root, root);
    const classified: readonly (LocalFile | IgnoredFile)[] = walked.paths.map((path: string) =>
        classify(root, path, path.slice(path.lastIndexOf(sep) + 1))
    );
    return {
        files: classified.filter((item): item is LocalFile => 'path' in item),
        ignored: [...walked.ignored, ...classified.filter((item): item is IgnoredFile => 'reason' in item)]
    };
}

function scanned(folder: string): Scanned {
    const root: string = resolve(folder);
    try {
        if (!statSync(root).isDirectory()) {
            throw new Error('not a directory');
        }
    } catch {
        throw usageError(`Não consegui ler a pasta ${folder}.`);
    }
    const result: Scanned = scan(root);
    if (result.files.length === 0) {
        throw usageError('Não há documentos para importar nesta pasta.', 'O Nexo lê PDF, DOCX, PPTX, XLSX, MD e TXT (até 25 MB cada).');
    }
    if (result.files.length > MAX_FILES) {
        throw usageError(
            `A pasta tem ${String(result.files.length)} documentos: o import manda até ${String(MAX_FILES)} por vez.`,
            'Importe por partes, uma subpasta de cada vez.'
        );
    }
    return result;
}

async function call(context: CliContext, options: ImportOptions, request: Call): Promise<unknown> {
    const response: ApiResponse = await clientOf(context, sessionOf(context, options)).request(request);
    return response.body;
}

function sleep(milliseconds: number): Promise<void> {
    return new Promise<void>((done: () => void) => {
        setTimeout(done, milliseconds);
    });
}

/** The seconds the API asks to wait on its rate limit (meta.retryAfterSeconds), or null when the error is something else. */
function rateWaitOf(error: unknown): number | null {
    if (!(error instanceof NexoApiError) || error.problem.type !== RATE_LIMITED) {
        return null;
    }
    const seconds: number = Number(error.problem.meta?.retryAfterSeconds);
    return Number.isFinite(seconds) ? Math.min(Math.max(seconds, 0), MAX_RATE_WAIT_SECONDS) : 1;
}

/** Each file spends two calls of the file class (the upload link and the confirmation), so a folder runs into the limit: wait as the API says and go on. */
async function paced(context: CliContext, options: ImportOptions, request: Call, waits: number = 0): Promise<unknown> {
    try {
        return await call(context, options, request);
    } catch (error: unknown) {
        const seconds: number | null = waits < MAX_RATE_WAITS ? rateWaitOf(error) : null;
        if (seconds === null) {
            throw error;
        }
        printNotice(context, `Limite de envios da API: esperando ${String(seconds)} s.`);
        await sleep(seconds * 1000);
        return paced(context, options, request, waits + 1);
    }
}

/** The name is only for the confirmation question: with --yes nobody reads it, and a failed lookup falls back to a generic phrase. */
async function areaNamed(context: CliContext, options: ImportOptions, id: string): Promise<AreaChoice> {
    if (options.yes === true) {
        return { id };
    }
    try {
        const list: AreaList = (await call(context, options, { method: 'GET', path: '/v1/brain/areas' })) as AreaList;
        const found: { readonly name: string } | undefined = list.areas.find((area) => area.id === id);
        return found === undefined ? { id } : { id, name: found.name };
    } catch {
        return { id };
    }
}

async function areaChosen(context: CliContext, options: ImportOptions): Promise<AreaChoice> {
    if (options.area !== undefined && options.area.trim() !== '') {
        return areaNamed(context, options, options.area);
    }
    if (!isInteractive(context)) {
        throw usageError('Falta --area <id> (o nível é a área).', 'Veja as áreas com `nexo brain areas`.');
    }
    const list: AreaList = (await call(context, options, { method: 'GET', path: '/v1/brain/areas' })) as AreaList;
    if (list.areas.length === 0) {
        throw usageError('A empresa não tem áreas: importe no nível da empresa (--scope company).');
    }
    list.areas.forEach((area, index: number) => {
        printNotice(context, `  ${String(index + 1)}. ${area.name}`);
    });
    const answer: string = await ask(context, 'Qual área? (número) ');
    const chosen: { readonly id: string; readonly name: string } | undefined = list.areas[Number(answer) - 1];
    if (chosen === undefined) {
        throw usageError(`Área "${answer}" não está na lista.`);
    }
    return { id: chosen.id, name: chosen.name };
}

function areaTarget(area: AreaChoice): Target {
    return { level: 'area', scopeId: area.id, ...(area.name === undefined ? {} : { scopeName: area.name }) };
}

function scopeOf(options: ImportOptions): ImportLevel | undefined {
    const scope: string | undefined = options.scope?.trim().toLowerCase();
    if (scope === undefined || scope === 'company' || scope === 'area') {
        return scope;
    }
    throw usageError(`Nível "${scope}" não vale para o import: use company (empresa) ou area.`);
}

async function askedTarget(context: CliContext, options: ImportOptions): Promise<Target> {
    if (!isInteractive(context)) {
        throw usageError(
            'Diga em que nível o import vale: --scope company (a empresa toda) ou --scope area --area <id>.',
            'Veja as áreas com `nexo brain areas`.'
        );
    }
    const answer: string = (await ask(context, 'Importar para a empresa toda ou para uma área? (empresa/area) ')).toLowerCase();
    if (/^(e|empresa|company)$/.test(answer)) {
        return { level: 'company' };
    }
    if (/^(a|area|área)$/.test(answer)) {
        return areaTarget(await areaChosen(context, options));
    }
    throw usageError(`Não entendi "${answer}": responda empresa ou area.`);
}

async function targetOf(context: CliContext, options: ImportOptions): Promise<Target> {
    const scope: ImportLevel | undefined = scopeOf(options);
    if (scope === 'company' && options.area !== undefined) {
        throw usageError('--area só vale com o nível area; tire --area ou use --scope area.');
    }
    if (scope === 'company') {
        return { level: 'company' };
    }
    if (scope === 'area' || options.area !== undefined) {
        return areaTarget(await areaChosen(context, options));
    }
    return askedTarget(context, options);
}

function whereOf(target: Target): string {
    return target.level === 'company' ? 'a empresa toda' : target.scopeName === undefined ? 'a área' : `a área ${target.scopeName}`;
}

/** What goes with every file: the chosen level, external only with --external (without it the API keeps the material internal) and the optional topics. */
function requestOf(target: Target, options: ImportOptions): Readonly<Record<string, unknown>> {
    return {
        level: target.level,
        ...(target.scopeId === undefined ? {} : { scopeId: target.scopeId }),
        ...(options.external === true ? { audience: 'external' } : {}),
        ...(options.topic === undefined || options.topic.length === 0 ? {} : { topics: options.topic })
    };
}

function describeScan(context: CliContext, found: Scanned, where: string, options: ImportOptions): void {
    const audience: string = options.external === true ? 'para clientes (externo)' : 'interno (só o time)';
    printNotice(context, `${String(found.files.length)} documento(s) para mandar para ${where}, como material ${audience}.`);
    for (const file of found.ignored) {
        printNotice(context, `Ignorado: ${file.fileName} (${file.reason}).`);
    }
}

async function upload(context: CliContext, ticket: UploadTicket, local: LocalFile): Promise<void> {
    let response: Response;
    try {
        response = await context.fetchFn(ticket.upload.url, {
            method: 'PUT',
            headers: { 'content-type': ticket.upload.headers['Content-Type'] },
            body: new Uint8Array(readFileSync(local.path))
        });
    } catch (error: unknown) {
        throw new CliError(
            `Não consegui enviar ${local.fileName}: ${error instanceof Error ? error.message : String(error)}.`,
            EXIT_CODES.failure
        );
    }
    if (!response.ok) {
        throw new CliError(
            `Não consegui enviar ${local.fileName}: o link respondeu ${String(response.status)}.`,
            EXIT_CODES.failure,
            'O link vale 15 minutos; rode o comando de novo: o que já entrou aparece como "já estava".'
        );
    }
}

/** A confirmation refused for this file (repeats a material, content of another format, too big) leaves it out and the rest goes on. */
function refusedFile(local: LocalFile, error: unknown): FileResult {
    if (!(error instanceof NexoApiError) || !FILE_REFUSALS.has(error.problem.status)) {
        throw error;
    }
    const outcome: Outcome = error.problem.type === DUPLICATE_MATERIAL ? 'already_there' : 'left_out';
    return { fileName: local.fileName, outcome, reason: error.problem.detail ?? error.problem.title };
}

async function sendFile(
    context: CliContext,
    options: ImportOptions,
    request: Readonly<Record<string, unknown>>,
    local: LocalFile
): Promise<FileResult> {
    const body: unknown = { ...request, fileName: local.fileName, sizeInBytes: local.sizeInBytes };
    const ticket: UploadTicket = (await paced(context, options, { method: 'POST', path: MATERIALS_PATH, body })) as UploadTicket;
    await upload(context, ticket, local);
    const confirmPath: string = `${MATERIALS_PATH}/${encodeURIComponent(ticket.material.id)}/versions/${encodeURIComponent(ticket.versionId)}/confirm`;
    try {
        const material: Material = (await paced(context, options, { method: 'POST', path: confirmPath })) as Material;
        return { fileName: local.fileName, outcome: 'entered', material };
    } catch (error: unknown) {
        return refusedFile(local, error);
    }
}

function resultLine(result: FileResult): string {
    const label: string = OUTCOME_LABELS[result.outcome];
    if (result.material !== undefined) {
        const audience: string = AUDIENCE_LABELS[result.material.audience] ?? result.material.audience;
        return `  ${label}: ${result.fileName} (material ${result.material.id}, ${audience})`;
    }
    return `  ${label}: ${result.fileName}${result.reason === undefined ? '' : ` (${result.reason})`}`;
}

async function sendAll(
    context: CliContext,
    options: ImportOptions,
    request: Readonly<Record<string, unknown>>,
    files: readonly LocalFile[]
): Promise<readonly FileResult[]> {
    const results: FileResult[] = [];
    for (const local of files) {
        const result: FileResult = await sendFile(context, options, request, local);
        results.push(result);
        if (options.json !== true) {
            printLine(context, resultLine(result));
        }
    }
    return results;
}

function countOf(results: readonly FileResult[], outcome: Outcome): string {
    return String(results.filter((result: FileResult) => result.outcome === outcome).length);
}

function printResult(context: CliContext, options: ImportOptions, results: readonly FileResult[], ignored: readonly IgnoredFile[]): void {
    if (options.json === true) {
        printJson(context, { files: results, ignored });
        return;
    }
    printLine(
        context,
        `Entraram ${countOf(results, 'entered')}; já estavam ${countOf(results, 'already_there')}; ficaram de fora ${countOf(results, 'left_out')}.`
    );
    if (results.some((result: FileResult) => result.outcome === 'entered')) {
        printLine(context, 'O Nexo lê cada material em seguida, e o que ele aprende entra na Base.');
    }
}

function forbiddenAsAdminOnly(error: unknown): unknown {
    if (
        error instanceof NexoApiError &&
        error.problem.status === 403 &&
        !NOT_ROLE_REFUSALS.some((suffix: string) => error.problem.type.endsWith(suffix))
    ) {
        return new CliError(
            'Subir material para a Base é só de admin.',
            EXIT_CODES.forbidden,
            'Peça a um admin da empresa para rodar este comando.'
        );
    }
    return error;
}

export async function brainImport(context: CliContext, folder: string, options: ImportOptions): Promise<void> {
    const found: Scanned = scanned(folder);
    const target: Target = await targetOf(context, options);
    const where: string = whereOf(target);
    describeScan(context, found, where, options);
    if (!(await confirmed(context, options.yes, `Mandar ${String(found.files.length)} documento(s) para ${where}?`))) {
        return;
    }
    try {
        const results: readonly FileResult[] = await sendAll(context, options, requestOf(target, options), found.files);
        printResult(context, options, results, found.ignored);
    } catch (error: unknown) {
        throw forbiddenAsAdminOnly(error);
    }
}
