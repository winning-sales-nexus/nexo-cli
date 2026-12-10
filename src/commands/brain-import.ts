import type { Dirent } from 'node:fs';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { clientOf, printJson, printLine, printNotice, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { pause } from '../documents/journey-api.js';
import { putSigned } from '../documents/transfer.js';
import { usageError } from '../errors.js';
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
const SKILLS_PATH: string = '/v1/brain/skills';
const MAX_FILE_BYTES: number = 25 * 1024 * 1024;
const MAX_NAME_CHARS: number = 200;
const SKILL_MAX_DESC_CHARS: number = 300;
const MAX_RATE_WAITS: number = 10;
const MAX_RATE_WAIT_SECONDS: number = 60;

const FORMATS: ReadonlySet<string> = new Set(['pdf', 'docx', 'pptx', 'xlsx', 'md', 'markdown', 'txt']);
const SKILL_FILE: RegExp = /^skill\.(md|markdown|txt)$/i;
const SKILL_FRONTMATTER: RegExp = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(['node_modules']);
const DUPLICATE_MATERIAL: string = 'knowledge.duplicate_material';
const SKILL_NAME_TAKEN: string = 'skills.name_taken';
const RATE_LIMITED: string = 'public_api.rate_limited';
const FILE_REFUSALS: ReadonlySet<number> = new Set([409, 422]);
const SKILL_REFUSALS: ReadonlySet<number> = new Set([400, 409, 422]);

type ImportLevel = 'company' | 'area';
type LocalKind = 'document' | 'skill';
type Outcome = 'entered' | 'already_there' | 'left_out';

const OUTCOME_LABELS: Readonly<Record<Outcome, string>> = { entered: 'entrou', already_there: 'já estava', left_out: 'ficou de fora' };
const AUDIENCE_LABELS: Readonly<Record<string, string>> = { internal: 'interno', external: 'para clientes' };

interface LocalFile {
    readonly kind: LocalKind;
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
    readonly areas: readonly { readonly id: string | null; readonly name: string | null }[];
}

interface Material {
    readonly id: string;
    readonly audience: string;
}

interface ImportedSkill {
    readonly id: string;
    readonly name: string;
    readonly status: string;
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
    readonly skill?: ImportedSkill;
    readonly reason?: string;
}

interface ParsedSkill {
    readonly name: string;
    readonly description: string;
    readonly body: string;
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
    if (sizeInBytes === 0) {
        return { fileName, reason: 'arquivo vazio' };
    }
    if (sizeInBytes > MAX_FILE_BYTES) {
        return { fileName, reason: 'acima de 25 MB' };
    }
    const kind: LocalKind = SKILL_FILE.test(name) ? 'skill' : 'document';
    return { kind, fileName, path, sizeInBytes };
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
        throw usageError(
            'Não há documentos nem skills para importar nesta pasta.',
            'O Nexo lê documentos (PDF, DOCX, PPTX, XLSX, MD, TXT até 25 MB) e skills (SKILL.md, skill.markdown, skill.txt).'
        );
    }
    return result;
}

async function call(context: CliContext, options: ImportOptions, request: Call): Promise<unknown> {
    const response: ApiResponse = await clientOf(context, sessionOf(context, options)).request(request);
    return response.body;
}

/** The seconds the API asks to wait on its rate limit (meta.retryAfterSeconds), or null when the error is something else. */
function rateWaitOf(error: unknown): number | null {
    if (!(error instanceof NexoApiError) || error.problem.type !== RATE_LIMITED) {
        return null;
    }
    const seconds: number = Number(error.problem.meta?.retryAfterSeconds);
    return Number.isFinite(seconds) ? Math.min(Math.max(seconds, 0), MAX_RATE_WAIT_SECONDS) : 1;
}

/** Each file spends API calls in rate-limited classes, so a folder may hit the limit: wait as the API asks and go on. */
async function paced(context: CliContext, options: ImportOptions, request: Call, waits: number = 0): Promise<unknown> {
    try {
        return await call(context, options, request);
    } catch (error: unknown) {
        const seconds: number | null = waits < MAX_RATE_WAITS ? rateWaitOf(error) : null;
        if (seconds === null) {
            throw error;
        }
        printNotice(context, `Limite de envios da API: esperando ${String(seconds)} s.`);
        await pause(context, seconds * 1000);
        return paced(context, options, request, waits + 1);
    }
}

/** The name is only for the confirmation question: with --yes nobody reads it, and a failed lookup falls back to a generic phrase. */
async function areaNamed(context: CliContext, options: ImportOptions, id: string): Promise<AreaChoice> {
    if (options.yes === true) {
        return { id };
    }
    try {
        const list: AreaList = (await call(context, options, { method: 'GET', path: '/v1/brain/index' })) as AreaList;
        const found: { readonly name: string | null } | undefined = list.areas.find((area) => area.id === id);
        return found?.name === undefined || found.name === null ? { id } : { id, name: found.name };
    } catch {
        return { id };
    }
}

async function areaChosen(context: CliContext, options: ImportOptions): Promise<AreaChoice> {
    if (options.area !== undefined && options.area.trim() !== '') {
        return areaNamed(context, options, options.area);
    }
    if (!isInteractive(context)) {
        throw usageError('Falta --area <id> (o nível é a área).', 'Veja as áreas com `nexo brain index`.');
    }
    const list: AreaList = (await call(context, options, { method: 'GET', path: '/v1/brain/index' })) as AreaList;
    const named: readonly { readonly id: string; readonly name: string }[] = list.areas.filter(
        (area): area is { readonly id: string; readonly name: string } => area.id !== null && area.name !== null
    );
    if (named.length === 0) {
        throw usageError('A empresa não tem áreas: importe no nível da empresa (--scope company).');
    }
    named.forEach((area, index: number) => {
        printNotice(context, `  ${String(index + 1)}. ${area.name}`);
    });
    const answer: string = await ask(context, 'Qual área? (número) ');
    const chosen: { readonly id: string; readonly name: string } | undefined = named[Number(answer) - 1];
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
            'Veja as áreas com `nexo brain index`.'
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

/** What goes with every document: the chosen level, external only with --external (without it the API keeps the material internal) and the optional topics. */
function requestOf(target: Target, options: ImportOptions): Readonly<Record<string, unknown>> {
    return {
        level: target.level,
        ...(target.scopeId === undefined ? {} : { scopeId: target.scopeId }),
        ...(options.external === true ? { audience: 'external' } : {}),
        ...(options.topic === undefined || options.topic.length === 0 ? {} : { topics: options.topic })
    };
}

function countByKind(files: readonly LocalFile[], kind: LocalKind): number {
    return files.filter((file: LocalFile) => file.kind === kind).length;
}

function scanHeadlineOf(found: Scanned, where: string, options: ImportOptions): string {
    const docs: number = countByKind(found.files, 'document');
    const skills: number = countByKind(found.files, 'skill');
    const audience: string = options.external === true ? 'para clientes (externo)' : 'interno (só o time)';
    if (skills === 0) {
        return `${String(docs)} documento(s) para mandar para ${where}, como material ${audience}.`;
    }
    if (docs === 0) {
        return `${String(skills)} skill(s) para mandar para ${where}, já ativa(s).`;
    }
    return `${String(docs)} documento(s) (material ${audience}) e ${String(skills)} skill(s) (já ativas) para mandar para ${where}.`;
}

function confirmQuestionOf(found: Scanned, where: string): string {
    const docs: number = countByKind(found.files, 'document');
    const skills: number = countByKind(found.files, 'skill');
    if (skills === 0) {
        return `Mandar ${String(docs)} documento(s) para ${where}?`;
    }
    if (docs === 0) {
        return `Mandar ${String(skills)} skill(s) para ${where}?`;
    }
    return `Mandar ${String(docs)} documento(s) e ${String(skills)} skill(s) para ${where}?`;
}

function describeScan(context: CliContext, found: Scanned, where: string, options: ImportOptions): void {
    printNotice(context, scanHeadlineOf(found, where, options));
    for (const file of found.ignored) {
        printNotice(context, `Ignorado: ${file.fileName} (${file.reason}).`);
    }
}

/**
 * The API keeps only the base name of the file, so a file in a subfolder also goes with its relative path as the material name:
 * two `objecoes.md` in different folders stay apart. Past the 200 characters of a name, the start of the path gives way.
 */
function namesOf(local: LocalFile): { readonly fileName: string; readonly name?: string } {
    const slash: number = local.fileName.lastIndexOf('/');
    if (slash < 0) {
        return { fileName: local.fileName };
    }
    const path: string = local.fileName;
    const name: string = path.length <= MAX_NAME_CHARS ? path : `…${path.slice(path.length - MAX_NAME_CHARS + 1)}`;
    return { fileName: path.slice(slash + 1), name };
}

function unquote(raw: string): string {
    const trimmed: string = raw.trim();
    if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
        return trimmed.slice(1, -1).trim();
    }
    return trimmed;
}

function frontmatterFieldOf(frontmatter: string, field: string): string {
    const prefix: string = `${field}:`;
    const line: string | undefined = frontmatter.split(/\r?\n/).find((candidate: string) => candidate.toLowerCase().startsWith(prefix));
    return line === undefined ? '' : unquote(line.slice(prefix.length));
}

function headingOf(body: string): string {
    const match: RegExpExecArray | null = /^#\s+(.+)$/m.exec(body);
    return match?.[1]?.trim() ?? '';
}

function firstLineOf(body: string): string {
    const line: string | undefined = body
        .split(/\r?\n/)
        .map((each: string) => each.trim())
        .find((each: string) => each !== '' && !each.startsWith('#'));
    return line === undefined ? '' : line.slice(0, SKILL_MAX_DESC_CHARS);
}

function fallbackSkillNameOf(fileName: string): string {
    const parts: readonly string[] = fileName.split('/');
    return parts.length >= 2 ? (parts[parts.length - 2] ?? fileName) : fileName;
}

function parsedSkillOf(local: LocalFile, rawContent: string): ParsedSkill | null {
    const match: RegExpExecArray | null = SKILL_FRONTMATTER.exec(rawContent);
    const frontmatter: string = match?.[1] ?? '';
    const body: string = rawContent.slice(match?.[0].length ?? 0).trim();
    if (body === '') {
        return null;
    }
    const name: string = frontmatterFieldOf(frontmatter, 'name') || headingOf(body) || fallbackSkillNameOf(local.fileName);
    const description: string = frontmatterFieldOf(frontmatter, 'description') || firstLineOf(body) || name;
    return { name, description, body };
}

/** A confirmation refused for this file (repeats a material, content of another format, too big) leaves it out and the rest goes on. */
function refusedFile(local: LocalFile, error: unknown): FileResult {
    if (!(error instanceof NexoApiError) || !FILE_REFUSALS.has(error.problem.status)) {
        throw error;
    }
    const outcome: Outcome = error.problem.type === DUPLICATE_MATERIAL ? 'already_there' : 'left_out';
    return { fileName: local.fileName, outcome, reason: error.problem.detail ?? error.problem.title };
}

function refusedSkill(local: LocalFile, error: unknown): FileResult {
    if (!(error instanceof NexoApiError) || !SKILL_REFUSALS.has(error.problem.status)) {
        throw error;
    }
    const outcome: Outcome = error.problem.type === SKILL_NAME_TAKEN ? 'already_there' : 'left_out';
    return { fileName: local.fileName, outcome, reason: error.problem.detail ?? error.problem.title };
}

async function sendDocument(
    context: CliContext,
    options: ImportOptions,
    request: Readonly<Record<string, unknown>>,
    local: LocalFile
): Promise<FileResult> {
    const body: unknown = { ...request, ...namesOf(local), sizeInBytes: local.sizeInBytes };
    const ticket: UploadTicket = (await paced(context, options, { method: 'POST', path: MATERIALS_PATH, body })) as UploadTicket;
    await putSigned(
        context,
        ticket.upload.url,
        ticket.upload.headers['Content-Type'],
        readFileSync(local.path),
        `Não consegui enviar ${local.fileName}`,
        'O link vale 15 minutos; rode o comando de novo: o que já entrou aparece como "já estava".'
    );
    const confirmPath: string = `${MATERIALS_PATH}/${encodeURIComponent(ticket.material.id)}/versions/${encodeURIComponent(ticket.versionId)}/confirm`;
    try {
        const material: Material = (await paced(context, options, { method: 'POST', path: confirmPath })) as Material;
        return { fileName: local.fileName, outcome: 'entered', material };
    } catch (error: unknown) {
        return refusedFile(local, error);
    }
}

async function sendSkill(context: CliContext, options: ImportOptions, target: Target, local: LocalFile): Promise<FileResult> {
    const parsed: ParsedSkill | null = parsedSkillOf(local, readFileSync(local.path, 'utf8'));
    if (parsed === null) {
        return { fileName: local.fileName, outcome: 'left_out', reason: 'skill sem corpo' };
    }
    const body: Readonly<Record<string, unknown>> = {
        level: target.level,
        ...(target.scopeId === undefined ? {} : { scopeId: target.scopeId }),
        name: parsed.name,
        description: parsed.description,
        body: parsed.body,
        origin: 'upload'
    };
    try {
        const skill: ImportedSkill = (await paced(context, options, { method: 'POST', path: SKILLS_PATH, body })) as ImportedSkill;
        return { fileName: local.fileName, outcome: 'entered', skill };
    } catch (error: unknown) {
        return refusedSkill(local, error);
    }
}

function resultLine(result: FileResult): string {
    const label: string = OUTCOME_LABELS[result.outcome];
    if (result.material !== undefined) {
        const audience: string = AUDIENCE_LABELS[result.material.audience] ?? result.material.audience;
        return `  ${label}: ${result.fileName} (material ${result.material.id}, ${audience})`;
    }
    if (result.skill !== undefined) {
        return `  ${label}: ${result.fileName} (skill ${result.skill.id}, ${result.skill.name}, ativa)`;
    }
    return `  ${label}: ${result.fileName}${result.reason === undefined ? '' : ` (${result.reason})`}`;
}

/** Fills `results` as each file ends, so a stop in the middle still has what already went. */
async function sendAll(
    context: CliContext,
    options: ImportOptions,
    target: Target,
    files: readonly LocalFile[],
    results: FileResult[]
): Promise<void> {
    const docRequest: Readonly<Record<string, unknown>> = requestOf(target, options);
    for (const local of files) {
        const result: FileResult =
            local.kind === 'skill'
                ? await sendSkill(context, options, target, local)
                : await sendDocument(context, options, docRequest, local);
        results.push(result);
        if (options.json !== true) {
            printLine(context, resultLine(result));
        }
    }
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
    if (results.some((result: FileResult) => result.outcome === 'entered' && result.material !== undefined)) {
        printLine(context, 'O Nexo lê cada material em seguida, e o que ele aprende entra na Base.');
    }
    if (results.some((result: FileResult) => result.outcome === 'entered' && result.skill !== undefined)) {
        printLine(context, 'As skills criadas já estão ativas no Cérebro.');
    }
}

export async function brainImport(context: CliContext, folder: string, options: ImportOptions): Promise<void> {
    const found: Scanned = scanned(folder);
    const target: Target = await targetOf(context, options);
    const where: string = whereOf(target);
    describeScan(context, found, where, options);
    if (!(await confirmed(context, options.yes, confirmQuestionOf(found, where)))) {
        return;
    }
    const results: FileResult[] = [];
    try {
        await sendAll(context, options, target, found.files, results);
    } catch (error: unknown) {
        if (options.json === true) {
            printJson(context, { files: results, ignored: found.ignored });
        }
        throw error;
    }
    printResult(context, options, results, found.ignored);
}
