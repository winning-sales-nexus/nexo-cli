import { createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { appUrlOf } from '../config/environments.js';
import type { Session } from '../config/session.js';
import { changeByPerson, reportLines } from '../connect/change-requests.js';
import { REQUESTED_CHANGES } from '../connect/change-requests.types.js';
import { requestChange, requestLocalChange } from '../connect/changes.js';
import { clientOf, printJson, printLine, printNotice, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { CliError, usageError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { ApiResponse, HttpMethod } from '../http/nexo-client.js';
import { NexoApiError } from '../http/problem.js';
import { readAll } from '../input/read-input.js';
import { openOrShow } from './connect-hosts.js';

export interface AppOptions extends GlobalOptions {
    readonly seq?: string;
    readonly preview?: boolean;
    readonly restoreSeq?: string;
    readonly out?: string;
    readonly outDir?: string;
    readonly file?: string;
    readonly manifest?: string;
    readonly code?: string;
    readonly baseSeq?: string;
    readonly summary?: string;
    readonly name?: string;
    readonly description?: string;
    readonly slug?: string;
    readonly profiles?: string;
    readonly teams?: string;
    readonly users?: string;
    readonly icon?: string;
    readonly confirm?: string | boolean;
    readonly yes?: boolean;
    readonly browser?: boolean;
}

interface AppSummary {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly description: string | null;
    readonly headSeq?: number;
    readonly publishedSeq: number | null;
    readonly allowedProfileIds: readonly string[];
    readonly allowedTeamIds: readonly string[];
    readonly allowedUserIds: readonly string[];
    readonly iconUrl: string | null;
    readonly link: string;
    readonly updatedAt: string;
}

interface AppVersion {
    readonly seq: number;
    readonly baseSeq: number;
    readonly origin: string;
    readonly summary: string | null;
    readonly createdAt: string;
}

interface AppBackendSource {
    readonly manifest: Record<string, unknown>;
    readonly code: string;
}

interface AppDetail extends AppSummary {
    readonly html: string | null;
    readonly backend?: AppBackendSource | null;
    readonly versionSeq: number | null;
    readonly previewLink?: string;
    readonly versions?: readonly AppVersion[];
}

const APPS: string = '/v1/connect/apps';
const HTML_MAX_BYTES: number = 512 * 1024;
const ICON_MAX_BYTES: number = 512 * 1024;
const UUID: RegExp = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function call(context: CliContext, session: Session, method: HttpMethod, path: string, body?: unknown): Promise<unknown> {
    const response: ApiResponse = await clientOf(context, session).request({
        method,
        path,
        ...(body === undefined ? {} : { body })
    });
    return response.body;
}

function appPath(appId: string): string {
    return `${APPS}/${encodeURIComponent(appId)}`;
}

function seqOf(value: string | undefined, flag: string, minimum: number): number | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < minimum) {
        throw usageError(`${flag} pede o número da versão, a partir de ${String(minimum)} (veio "${value}").`);
    }
    return Number(value);
}

async function listApps(context: CliContext, session: Session): Promise<readonly AppSummary[]> {
    return (await call(context, session, 'GET', APPS)) as readonly AppSummary[];
}

async function resolveApp(context: CliContext, session: Session, ref: string): Promise<AppSummary> {
    const wanted: string = ref.trim();
    if (UUID.test(wanted)) {
        return (await call(context, session, 'GET', appPath(wanted))) as AppDetail;
    }
    const found: AppSummary | undefined = (await listApps(context, session)).find((app: AppSummary) => app.slug === wanted);
    if (found === undefined) {
        throw new CliError(`Não achei o app ${wanted} entre os que você vê.`, EXIT_CODES.notFound, 'Veja os apps com `nexo apps list`.');
    }
    return found;
}

async function detailOf(context: CliContext, session: Session, ref: string, seq: number | undefined): Promise<AppDetail> {
    const query: string = seq === undefined ? '' : `?seq=${String(seq)}`;
    const wanted: string = ref.trim();
    const appId: string = UUID.test(wanted) ? wanted : (await resolveApp(context, session, wanted)).id;
    return (await call(context, session, 'GET', `${appPath(appId)}${query}`)) as AppDetail;
}

function linkOf(session: Session, app: AppSummary): string {
    return app.link.startsWith('/') ? `${appUrlOf(session.apiUrl)}${app.link}` : app.link;
}

function stateOf(app: AppSummary): string {
    const published: string = app.publishedSeq === null ? 'não publicado' : `publicada a versão ${String(app.publishedSeq)}`;
    if (app.headSeq === undefined) {
        return published;
    }
    const head: string = app.headSeq === 0 ? 'sem HTML ainda' : `a mais nova é a ${String(app.headSeq)}`;
    return `${published}, ${head}`;
}

function accessOf(app: AppSummary): string {
    const total: number = app.allowedProfileIds.length + app.allowedTeamIds.length + app.allowedUserIds.length;
    if (total === 0) {
        return 'Acesso: só quem edita o app.';
    }
    return `Acesso além de quem edita: ${String(app.allowedProfileIds.length)} perfis, ${String(app.allowedTeamIds.length)} equipes e ${String(app.allowedUserIds.length)} usuários.`;
}

export async function appsList(context: CliContext, options: AppOptions): Promise<void> {
    const session: Session = sessionOf(context, options);
    const apps: readonly AppSummary[] = await listApps(context, session);
    if (options.json === true) {
        printJson(context, apps);
        return;
    }
    if (apps.length === 0) {
        printLine(context, 'Nenhum Nexo App que você veja. Crie um com `nexo apps create`.');
        return;
    }
    apps.forEach((app: AppSummary) => {
        printLine(context, `${app.slug}  ${app.name}  (${stateOf(app)})  ${linkOf(session, app)}`);
    });
}

function printDetail(context: CliContext, session: Session, app: AppDetail): void {
    printLine(context, `${app.name}  /apps/${app.slug}  (${app.id})`);
    printLine(context, `Estado: ${stateOf(app)}.`);
    if (app.description !== null && app.description !== '') {
        printLine(context, `Descrição: ${app.description}`);
    }
    printLine(context, accessOf(app));
    for (const [label, ids] of [
        ['Perfis', app.allowedProfileIds],
        ['Equipes', app.allowedTeamIds],
        ['Usuários', app.allowedUserIds]
    ] as const) {
        if (ids.length > 0) {
            printLine(context, `  ${label}: ${ids.join(', ')}`);
        }
    }
    if ((app.versions ?? []).length > 0) {
        printLine(context, 'Versões:');
    }
    (app.versions ?? []).forEach((version: AppVersion) => {
        printLine(context, `  ${String(version.seq)}  ${version.createdAt}  ${version.origin}  ${version.summary ?? ''}`.trimEnd());
    });
    printLine(context, `Link: ${linkOf(session, app)}`);
    printPreview(context, app);
}

function saveHtml(context: CliContext, app: AppDetail, out: string, ref: string): void {
    if (app.html === null || app.versionSeq === null) {
        throw new CliError(
            `${app.name} ainda não tem HTML.`,
            EXIT_CODES.failure,
            `Grave a primeira versão com \`nexo apps push ${ref} <arquivo>\`.`
        );
    }
    if (out === '-') {
        context.stdout.write(app.html);
        return;
    }
    try {
        writeFileSync(out, app.html);
    } catch {
        throw new CliError(`Não consegui gravar ${out}.`, EXIT_CODES.failure);
    }
    printNotice(context, `HTML da versão ${String(app.versionSeq)} gravado em ${out}.`);
    printNotice(context, `Para gravar a sua mudança: nexo apps push ${ref} ${out} --base-seq ${String(app.headSeq ?? app.versionSeq)}`);
}

function writeTextFile(path: string, content: string): void {
    try {
        writeFileSync(path, content);
    } catch {
        throw new CliError(`Não consegui gravar ${path}.`, EXIT_CODES.failure);
    }
}

function createAppDir(dir: string): void {
    try {
        mkdirSync(dir, { recursive: true });
    } catch {
        throw new CliError(`Não consegui criar a pasta ${dir}.`, EXIT_CODES.failure);
    }
}

function saveAppDir(context: CliContext, app: AppDetail, dir: string, ref: string): void {
    const backend: AppBackendSource | null = app.backend ?? null;
    if (app.versionSeq === null || (app.html === null && backend === null)) {
        throw new CliError(
            `${app.name} ainda não tem HTML nem backend.`,
            EXIT_CODES.failure,
            `Grave a primeira versão com \`nexo apps push ${ref} <arquivo>\`.`
        );
    }
    createAppDir(dir);
    const parts: string[] = [];
    if (app.html !== null) {
        writeTextFile(join(dir, 'app.html'), app.html);
        parts.push(join(dir, 'app.html'));
    }
    if (backend !== null) {
        writeTextFile(join(dir, 'manifest.json'), `${JSON.stringify(backend.manifest, null, 2)}\n`);
        writeTextFile(join(dir, 'backend.ts'), backend.code);
        parts.push(`--manifest ${join(dir, 'manifest.json')} --code ${join(dir, 'backend.ts')}`);
    }
    printNotice(context, `Arquivos da versão ${String(app.versionSeq)} gravados em ${dir}.`);
    printNotice(
        context,
        `Para gravar a sua mudança: nexo apps push ${ref} ${parts.join(' ')} --base-seq ${String(app.headSeq ?? app.versionSeq)}`
    );
}

export async function appsGet(context: CliContext, ref: string, options: AppOptions): Promise<void> {
    if (options.out !== undefined && options.outDir !== undefined) {
        throw usageError('Use --out ou --out-dir, um de cada vez.');
    }
    if (options.out === '-' && options.json === true) {
        throw usageError('--out - já escreve o HTML no stdout; tire o --json.');
    }
    const session: Session = sessionOf(context, options);
    const app: AppDetail = await detailOf(context, session, ref, seqOf(options.seq, '--seq', 1));
    if (options.out !== undefined) {
        saveHtml(context, app, options.out, ref);
    }
    if (options.outDir !== undefined) {
        saveAppDir(context, app, options.outDir, ref);
    }
    if (options.out === '-') {
        return;
    }
    if (options.json === true) {
        printJson(context, app);
        return;
    }
    printDetail(context, session, app);
    printEditCommands(context, ref, app, options);
}

function printEditCommands(context: CliContext, ref: string, app: AppDetail, options: AppOptions): void {
    if (app.versionSeq !== null && app.headSeq !== undefined && app.versionSeq !== app.headSeq) {
        printNotice(
            context,
            `Para retomar a versão inteira como rascunho: nexo apps push ${ref} --restore-seq ${String(app.versionSeq)} --base-seq ${String(app.headSeq)}`
        );
    }
    if (options.out === undefined && options.outDir === undefined && app.html !== null) {
        printNotice(context, `Para editar o HTML: nexo apps get ${ref} --seq ${String(app.versionSeq)} --out app.html`);
    }
}

function printPreview(context: CliContext, app: AppDetail): void {
    if (app.previewLink && app.versionSeq !== null) {
        printLine(context, `Prévia da versão ${String(app.versionSeq)}: ${app.previewLink}`);
    }
}

async function appsPreview(context: CliContext, ref: string, options: AppOptions): Promise<void> {
    const session: Session = sessionOf(context, options);
    const app: AppDetail = await detailOf(context, session, ref, seqOf(options.seq, '--seq', 1));
    if (app.versionSeq === null) {
        throw new CliError(
            `${app.name} ainda não tem uma versão para abrir.`,
            EXIT_CODES.notFound,
            `Grave a primeira com \`nexo apps push ${ref} <arquivo>\`.`
        );
    }
    if (!app.previewLink) {
        throw new CliError('O Nexo não devolveu o link da prévia desta versão.', EXIT_CODES.failure);
    }
    if (options.json === true) {
        printJson(context, { id: app.id, slug: app.slug, versionSeq: app.versionSeq, previewLink: app.previewLink });
        return;
    }
    if (options.browser === false) {
        printLine(context, app.previewLink);
        return;
    }
    await openOrShow(context, session, app.previewLink, `a prévia de ${app.name} (versão ${String(app.versionSeq)})`);
}

async function htmlOf(context: CliContext, file: string): Promise<string> {
    const label: string = file === '-' ? 'o stdin' : file;
    let html: string;
    try {
        html = await readAll(file === '-' ? context.stdin : createReadStream(file));
    } catch {
        throw usageError(`Não consegui ler ${label}.`);
    }
    if (html.trim() === '') {
        throw usageError(`${label} está vazio.`);
    }
    const size: number = Buffer.byteLength(html, 'utf8');
    if (size > HTML_MAX_BYTES) {
        throw usageError(`${label} tem ${String(Math.ceil(size / 1024))} KB; o Nexo aceita até 512 KB por versão.`);
    }
    return html;
}

function idsOf(value: string | undefined, flag: string): readonly string[] | undefined {
    if (value === undefined) {
        return undefined;
    }
    const ids: readonly string[] = value
        .split(',')
        .map((id: string) => id.trim())
        .filter((id: string) => id !== '');
    const invalid: readonly string[] = ids.filter((id: string) => !UUID.test(id));
    if (invalid.length > 0) {
        throw usageError(`${flag} pede ids (UUID) separados por vírgula; estes não são: ${invalid.join(', ')}.`);
    }
    return ids;
}

function accessFieldsOf(options: AppOptions): Record<string, readonly string[]> {
    const fields: Record<string, readonly string[]> = {};
    for (const [key, value, flag] of [
        ['allowedProfileIds', options.profiles, '--profiles'],
        ['allowedTeamIds', options.teams, '--teams'],
        ['allowedUserIds', options.users, '--users']
    ] as const) {
        const ids: readonly string[] | undefined = idsOf(value, flag);
        if (ids !== undefined) {
            fields[key] = ids;
        }
    }
    return fields;
}

function textFieldsOf(options: AppOptions): Record<string, string | null> {
    const fields: Record<string, string | null> = {};
    if (options.name !== undefined) {
        fields['name'] = options.name.trim();
    }
    if (options.description !== undefined) {
        fields['description'] = options.description.trim() === '' ? null : options.description.trim();
    }
    if (options.slug !== undefined) {
        fields['slug'] = options.slug.trim();
    }
    return fields;
}

/** O ícone como o Nexo recebe: o PNG do arquivo em base64, ou null com `--icon ""`, que tira. Quem confere se é um PNG é o Nexo. */
async function iconFieldOf(options: AppOptions): Promise<{ readonly iconPng?: string | null }> {
    if (options.icon === undefined) {
        return {};
    }
    const file: string = options.icon.trim();
    if (file === '') {
        return { iconPng: null };
    }
    let bytes: Buffer;
    try {
        bytes = await readFile(file);
    } catch {
        throw usageError(`Não consegui ler ${file}.`);
    }
    if (bytes.length === 0) {
        throw usageError(`${file} está vazio.`);
    }
    if (bytes.length > ICON_MAX_BYTES) {
        throw usageError(`${file} tem ${String(Math.ceil(bytes.length / 1024))} KB; o Nexo aceita um ícone PNG de até 512 KB.`);
    }
    return { iconPng: bytes.toString('base64') };
}

/** Uma API anterior ao ícone pela CLI recusa o campo que não conhece (400, `unrecognized_keys` com `iconPng`). */
function iconUnknownTo(error: unknown): boolean {
    if (!(error instanceof NexoApiError) || error.problem.status !== 400) {
        return false;
    }
    const meta: string = JSON.stringify(error.problem.meta ?? {});
    return meta.includes('unrecognized_keys') && meta.includes('iconPng');
}

async function withIcon<T>(sent: boolean, act: () => Promise<T>): Promise<T> {
    try {
        return await act();
    } catch (error: unknown) {
        if (sent && iconUnknownTo(error)) {
            throw new CliError(
                'A API do Nexo ainda não aceita o ícone pela CLI. Nada foi mudado.',
                EXIT_CODES.failure,
                'Troque o ícone na tela do app, ou peça ao assistente do Nexo Connect (app_update), até a API ser atualizada.'
            );
        }
        throw error;
    }
}

function summaryOf(options: AppOptions): Record<string, string> {
    const summary: string = (options.summary ?? '').trim();
    return summary === '' ? {} : { summary };
}

function printNextStep(context: CliContext, app: AppDetail, ref: string): void {
    printLine(context, `Estado: ${stateOf(app)}.`);
    printPreview(context, app);
    if (app.versionSeq !== null && app.versionSeq !== app.publishedSeq) {
        printLine(context, `Para pôr no ar: nexo apps publish ${ref} --seq ${String(app.versionSeq)}`);
    }
}

export async function appsCreate(context: CliContext, slug: string, options: AppOptions): Promise<void> {
    const name: string = (options.name ?? '').trim();
    if (name === '') {
        throw usageError('Diga o nome do app com --name.');
    }
    const html: Record<string, string> = options.file === undefined ? {} : { html: await htmlOf(context, options.file) };
    const icon: { readonly iconPng?: string } = await newIconOf(options);
    const session: Session = sessionOf(context, options);
    const created: AppDetail = (await call(context, session, 'POST', APPS, {
        ...textFieldsOf(options),
        slug: slug.trim(),
        name,
        ...accessFieldsOf(options),
        ...html,
        ...summaryOf(options)
    })) as AppDetail;
    const app: AppDetail = icon.iconPng === undefined ? created : await iconOnCreated(context, session, created, icon);
    if (options.json === true) {
        printJson(context, app);
        return;
    }
    printLine(context, `App ${created.name} criado em ${linkOf(session, created)}.`);
    if (app.iconUrl !== null) {
        printLine(context, 'Ícone posto.');
    }
    printLine(context, accessOf(created));
    if (created.versionSeq === null) {
        printLine(context, `Grave o HTML com: nexo apps push ${created.slug} <arquivo>`);
        return;
    }
    printNextStep(context, created, created.slug);
}

async function newIconOf(options: AppOptions): Promise<{ readonly iconPng?: string }> {
    const { iconPng }: { readonly iconPng?: string | null } = await iconFieldOf(options);
    if (iconPng === null) {
        throw usageError('Um app novo não tem ícone para tirar: passe o arquivo PNG em --icon.');
    }
    return iconPng === undefined ? {} : { iconPng };
}

/** O app acabou de nascer, fora do ar: o ícone entra direto. Se não entrar, o app fica criado e a mensagem diz como pôr o ícone depois. */
async function iconOnCreated(
    context: CliContext,
    session: Session,
    created: AppDetail,
    icon: { readonly iconPng?: string | null }
): Promise<AppDetail> {
    try {
        const updated: AppSummary = (await withIcon(true, () => call(context, session, 'PATCH', appPath(created.id), icon))) as AppSummary;
        return { ...created, iconUrl: updated.iconUrl, updatedAt: updated.updatedAt };
    } catch (error: unknown) {
        printNotice(context, `App ${created.name} criado em ${linkOf(session, created)}, mas sem o ícone.`);
        printNotice(context, `Para pôr o ícone depois: nexo apps update ${created.slug} --icon <arquivo.png>`);
        throw error;
    }
}

function baseSeqOf(context: CliContext, options: AppOptions, app: AppSummary): number {
    const given: number | undefined = seqOf(options.baseSeq, '--base-seq', 0);
    if (given !== undefined) {
        return given;
    }
    if (app.headSeq === undefined) {
        throw usageError('Diga a versão que você leu com --base-seq: o Nexo não mostrou a mais nova para você.');
    }
    printNotice(
        context,
        `Gravando sobre a versão ${String(app.headSeq)}, a mais nova agora. Para o Nexo recusar se alguém gravar antes de você, passe --base-seq com a versão que você leu.`
    );
    return app.headSeq;
}

function conflictOf(error: unknown, ref: string, file: string | undefined, options: AppOptions): unknown {
    if (!(error instanceof NexoApiError) || error.problem.status !== 409) {
        return error;
    }
    const head: unknown = error.problem.meta?.headSeq;
    const newest: string = typeof head === 'number' ? String(head) : '<a mais nova>';
    if (options.manifest !== undefined && options.code !== undefined) {
        const html: string = file === undefined ? '' : `${file} `;
        const files: string = `${html}--manifest ${options.manifest} --code ${options.code}`;
        return new NexoApiError(
            error.problem,
            `Outra pessoa ou IA gravou a versão ${newest} depois da que você leu, e nada foi gravado. Baixe a mais nova em outra pasta com \`nexo apps get ${ref} --out-dir <outra-pasta>\`, junte as mudanças nos seus arquivos e rode \`nexo apps push ${ref} ${files} --base-seq ${newest}\`.`
        );
    }
    if (file === undefined) {
        return new NexoApiError(
            error.problem,
            `Outra pessoa ou IA gravou a versão ${newest}. Nada foi restaurado. Reveja o app com \`nexo apps get ${ref}\` antes de tentar de novo.`
        );
    }
    return new NexoApiError(
        error.problem,
        `Outra pessoa ou IA gravou a versão ${newest} depois da que você leu, e nada foi gravado. Baixe a mais nova com \`nexo apps get ${ref} --out <outro-arquivo>\`, junte as suas mudanças em ${file} e rode \`nexo apps push ${ref} ${file} --base-seq ${newest}\`.`
    );
}

async function readTextOption(path: string, label: string): Promise<string> {
    let text: string;
    try {
        text = await readFile(path, 'utf8');
    } catch {
        throw usageError(`Não consegui ler ${label} em ${path}.`);
    }
    if (text.trim() === '') {
        throw usageError(`${path} está vazio.`);
    }
    return text;
}

function parseManifestJson(raw: string, path: string): Record<string, unknown> {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw) as unknown;
    } catch {
        throw usageError(`${path} não é um JSON válido.`);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw usageError(`${path} precisa conter um objeto JSON de manifesto.`);
    }
    return parsed as Record<string, unknown>;
}

async function backendOf(options: AppOptions): Promise<AppBackendSource | undefined> {
    if (options.manifest === undefined && options.code === undefined) {
        return undefined;
    }
    if (options.manifest === undefined || options.code === undefined) {
        throw usageError('Passe --manifest e --code juntos para gravar o backend do app.');
    }
    const rawManifest: string = await readTextOption(options.manifest, 'o manifesto');
    const code: string = await readTextOption(options.code, 'o código do backend');
    return { manifest: parseManifestJson(rawManifest, options.manifest), code };
}

function assertPushMode(restoreSeq: number | undefined, hasFile: boolean, hasBackend: boolean): void {
    if (restoreSeq !== undefined && (hasFile || hasBackend)) {
        throw usageError('Use --restore-seq sozinho, sem arquivo HTML, --manifest ou --code.');
    }
    if (restoreSeq === undefined && !hasFile && !hasBackend) {
        throw usageError('Informe um arquivo HTML, --manifest com --code ou --restore-seq.');
    }
}

async function pushFieldsOf(context: CliContext, file: string | undefined, options: AppOptions): Promise<Record<string, unknown>> {
    const restoreSeq: number | undefined = seqOf(options.restoreSeq, '--restore-seq', 1);
    const hasBackend: boolean = options.manifest !== undefined || options.code !== undefined;
    assertPushMode(restoreSeq, file !== undefined, hasBackend);
    if (restoreSeq !== undefined) {
        return { restoreSeq };
    }
    const fields: Record<string, unknown> = {};
    if (file !== undefined) {
        fields['html'] = await htmlOf(context, file);
    }
    const backend: AppBackendSource | undefined = await backendOf(options);
    if (backend !== undefined) {
        fields['backend'] = backend;
    }
    return fields;
}

export async function appsPush(context: CliContext, ref: string, file: string | undefined, options: AppOptions): Promise<void> {
    const fields: Record<string, unknown> = await pushFieldsOf(context, file, options);
    const session: Session = sessionOf(context, options);
    const app: AppSummary = await resolveApp(context, session, ref);
    const body: Record<string, unknown> = { baseSeq: baseSeqOf(context, options, app), ...fields, ...summaryOf(options) };
    const written: AppDetail = (await call(context, session, 'POST', `${appPath(app.id)}/versions`, body).catch((error: unknown) => {
        throw conflictOf(error, ref, file, options);
    })) as AppDetail;
    if (options.json === true) {
        printJson(context, written);
        return;
    }
    printLine(
        context,
        `Versão ${String(written.versionSeq ?? written.headSeq ?? '')} de ${written.name} gravada. O que está no ar não muda até publicar.`
    );
    printNextStep(context, written, ref);
}

function reportUpdated(context: CliContext, session: Session, updated: AppSummary, icon: { readonly iconPng?: string | null }): void {
    printLine(context, `${updated.name} atualizado.`);
    if (icon.iconPng !== undefined) {
        printLine(context, icon.iconPng === null ? 'Ícone tirado.' : 'Ícone trocado.');
    }
    printLine(context, accessOf(updated));
    printLine(context, `Link: ${linkOf(session, updated)}`);
}

export async function appsUpdate(context: CliContext, ref: string, options: AppOptions): Promise<void> {
    const icon: { readonly iconPng?: string | null } = await iconFieldOf(options);
    const patch: Record<string, unknown> = { ...textFieldsOf(options), ...accessFieldsOf(options), ...icon };
    if (Object.keys(patch).length === 0) {
        throw usageError('Diga o que mudar: --name, --description, --slug, --icon, --profiles, --teams ou --users.');
    }
    const session: Session = sessionOf(context, options);
    const app: AppSummary = await resolveApp(context, session, ref);
    const updateNow = async (): Promise<void> => {
        const updated: AppSummary = (await call(context, session, 'PATCH', appPath(app.id), patch)) as AppSummary;
        if (options.json === true) {
            printJson(context, updated);
            return;
        }
        reportUpdated(context, session, updated, icon);
    };
    await withIcon(icon.iconPng !== undefined, async () => {
        if (app.publishedSeq === null) {
            await updateNow();
            return;
        }
        await changeByPerson(context, session, {
            ask: { change: REQUESTED_CHANGES.updateApp, appId: app.id, app: patch },
            options,
            report: (result: unknown) => {
                reportUpdated(context, session, result as AppSummary, icon);
            },
            legacy: updateNow
        });
    });
}

function publishedLines(session: Session, published: AppSummary): readonly string[] {
    return [`No ar: versão ${String(published.publishedSeq)} em ${linkOf(session, published)}`, accessOf(published)];
}

export async function appsPublish(context: CliContext, ref: string, options: AppOptions): Promise<void> {
    const seq: number | undefined = seqOf(options.seq, '--seq', 1);
    const session: Session = sessionOf(context, options);
    const app: AppSummary = await resolveApp(context, session, ref);
    await changeByPerson(context, session, {
        ask: { change: REQUESTED_CHANGES.publishApp, appId: app.id, ...(seq === undefined ? {} : { seq }) },
        options,
        report: reportLines(context, (result: unknown) => publishedLines(session, result as AppSummary)),
        legacy: () => publishWithToken(context, session, { ref, appId: app.id, seq }, options)
    });
}

async function publishWithToken(
    context: CliContext,
    session: Session,
    { ref, appId, seq }: { readonly ref: string; readonly appId: string; readonly seq: number | undefined },
    options: AppOptions
): Promise<void> {
    await requestChange(context, session, {
        base: appPath(appId),
        path: 'publish',
        body: seq === undefined ? {} : { seq },
        command: `nexo apps publish ${ref}${seq === undefined ? '' : ` --seq ${String(seq)}`}`,
        summarize: (body: unknown) => publishedLines(session, body as AppSummary),
        confirm: typeof options.confirm === 'string' ? options.confirm : undefined,
        yes: options.yes === true,
        json: options.json === true
    });
}

export async function appsUnpublish(context: CliContext, ref: string, options: AppOptions): Promise<void> {
    const session: Session = sessionOf(context, options);
    const app: AppSummary = await resolveApp(context, session, ref);
    if (app.publishedSeq === null) {
        printLine(context, `${app.name} não está publicado. Nada mudou.`);
        return;
    }
    const report = (): void => {
        printLine(context, `${app.name} saiu do ar.`);
    };
    await changeByPerson(context, session, {
        ask: { change: REQUESTED_CHANGES.unpublishApp, appId: app.id },
        options,
        report,
        legacy: () => unpublishLocally(context, session, options, { ref, app, report })
    });
}

async function unpublishLocally(
    context: CliContext,
    session: Session,
    options: AppOptions,
    { ref, app, report }: { readonly ref: string; readonly app: AppSummary; readonly report: () => void }
): Promise<void> {
    await requestLocalChange(context, {
        preview: {
            title: `Tirar ${app.name} do ar`,
            changes: [
                `/apps/${app.slug} sai do ar: só quem edita continua abrindo a prévia.`,
                'As versões continuam guardadas; `nexo apps publish` põe de volta.'
            ]
        },
        command: `nexo apps unpublish ${ref}`,
        confirmed: options.confirm === true,
        yes: options.yes === true,
        json: options.json === true,
        apply: () => clientOf(context, session).request({ method: 'POST', path: `${appPath(app.id)}/unpublish` }),
        report
    });
}

/** Um app no ar não se apaga: a recusa do Nexo ganha o comando que tira este app do ar. */
function onAirOf(error: unknown, ref: string): unknown {
    if (!(error instanceof NexoApiError) || error.problem.type !== 'connect.app_on_air') {
        return error;
    }
    return new NexoApiError(error.problem, `Tire o app do ar antes com \`nexo apps unpublish ${ref}\` e peça para apagar de novo.`);
}

export async function appsDelete(context: CliContext, ref: string, options: AppOptions): Promise<void> {
    const session: Session = sessionOf(context, options);
    const app: AppSummary = await resolveApp(context, session, ref);
    await changeByPerson(context, session, {
        ask: { change: REQUESTED_CHANGES.deleteApp, appId: app.id },
        options,
        report: () => {
            printLine(context, `${app.name} foi apagado, com as versões e o ícone.`);
        }
    }).catch((error: unknown) => {
        throw onAirOf(error, ref);
    });
}

export async function appsOpen(context: CliContext, ref: string, options: AppOptions): Promise<void> {
    if (options.preview || options.seq !== undefined) {
        return appsPreview(context, ref, options);
    }
    const session: Session = sessionOf(context, options);
    const app: AppSummary = await resolveApp(context, session, ref);
    const link: string = linkOf(session, app);
    if (options.json === true) {
        printJson(context, { id: app.id, slug: app.slug, publishedSeq: app.publishedSeq, link });
        return;
    }
    if (app.publishedSeq === null) {
        const next: string = app.headSeq === 0 ? `nexo apps push ${ref} <arquivo>` : `nexo apps open ${ref} --preview`;
        printNotice(context, `${app.name} ainda não está publicado. Para ver um rascunho, use \`${next}\`.`);
    }
    if (options.browser === false) {
        printLine(context, link);
        return;
    }
    await openOrShow(context, session, link, `o app ${app.name}`);
}
