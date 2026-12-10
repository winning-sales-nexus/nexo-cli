import { createReadStream } from 'node:fs';
import { clientOf, printJson, printLine, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { usageError } from '../errors.js';
import type { ApiResponse, HttpMethod } from '../http/nexo-client.js';
import { readAll } from '../input/read-input.js';
import { roleOf } from './agents.js';

export interface GuideOptions extends GlobalOptions {
    readonly status?: string;
    readonly name?: string;
    readonly description?: string;
    readonly text?: string;
    readonly textFile?: string;
    readonly expectedVersion?: string;
}

interface GuideSummary {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly status: string;
    readonly version: number;
}

interface Guide extends GuideSummary {
    readonly text: string;
}

interface GuideList {
    readonly guides: readonly GuideSummary[];
}

interface GuideRequest {
    readonly method: HttpMethod;
    readonly path: string;
    readonly query?: Readonly<Record<string, string>>;
    readonly body?: unknown;
}

const STATES: Readonly<Record<string, string>> = { active: 'ligado', disabled: 'desligado' };

/** The role is checked before any call: a wrong one is a usage error, as in the rest of `nexo agents`. */
function guidesPath(rawRole: string, guideId?: string, suffix: string = ''): string {
    const base: string = `/v1/admin/attendance-agents/${roleOf(rawRole)}/guides`;
    return guideId === undefined ? base : `${base}/${encodeURIComponent(guideId)}${suffix}`;
}

async function call(context: CliContext, options: GlobalOptions, request: GuideRequest): Promise<unknown> {
    const response: ApiResponse = await clientOf(context, sessionOf(context, options)).request(request);
    return response.body;
}

function summaryLines(guide: GuideSummary): readonly string[] {
    const state: string = STATES[guide.status] ?? guide.status;
    return [`${guide.id}  ${state.padEnd(9)}  v${String(guide.version)}  ${guide.name}`, `  quando usar: ${guide.description}`];
}

function printGuide(context: CliContext, guide: Guide): void {
    [...summaryLines(guide), '', guide.text].forEach((line: string) => {
        printLine(context, line);
    });
}

function printSaved(context: CliContext, options: GlobalOptions, guide: Guide, done: string): void {
    if (options.json === true) {
        printJson(context, guide);
        return;
    }
    printLine(context, done);
    printGuide(context, guide);
}

export async function guidesList(context: CliContext, rawRole: string, options: GuideOptions): Promise<void> {
    const path: string = guidesPath(rawRole);
    const query: Readonly<Record<string, string>> = options.status === undefined ? {} : { status: options.status };
    const list: GuideList = (await call(context, options, { method: 'GET', path, query })) as GuideList;
    if (options.json === true) {
        printJson(context, list);
        return;
    }
    if (list.guides.length === 0) {
        printLine(context, 'Nenhum guia.');
        return;
    }
    list.guides.flatMap(summaryLines).forEach((line: string) => {
        printLine(context, line);
    });
}

export async function guidesShow(context: CliContext, rawRole: string, guideId: string, options: GuideOptions): Promise<void> {
    const guide: Guide = (await call(context, options, { method: 'GET', path: guidesPath(rawRole, guideId) })) as Guide;
    if (options.json === true) {
        printJson(context, guide);
        return;
    }
    printGuide(context, guide);
}

async function textOf(context: CliContext, options: GuideOptions): Promise<string | undefined> {
    if (options.text !== undefined && options.textFile !== undefined) {
        throw usageError('Escolha --text ou --text-file, não os dois.');
    }
    if (options.textFile === undefined) {
        return options.text;
    }
    try {
        return await readAll(options.textFile === '-' ? context.stdin : createReadStream(options.textFile));
    } catch {
        throw usageError(`Não consegui ler ${options.textFile === '-' ? 'o stdin' : options.textFile}.`);
    }
}

export async function guidesCreate(context: CliContext, rawRole: string, options: GuideOptions): Promise<void> {
    const path: string = guidesPath(rawRole);
    const text: string | undefined = await textOf(context, options);
    if (options.name === undefined || options.description === undefined || text === undefined) {
        throw usageError('Diga o nome (--name), quando o agente abre o guia (--description) e o texto (--text ou --text-file).');
    }
    const body: Readonly<Record<string, string>> = { name: options.name, description: options.description, text };
    const guide: Guide = (await call(context, options, { method: 'POST', path, body })) as Guide;
    printSaved(context, options, guide, 'Guia criado e ligado: vale no próximo turno do agente.');
}

/** The version the person read (`--expected-version`), passed to the API so it refuses the edit if the guide changed since then. */
function expectedVersionOf(raw: string | undefined): number | undefined {
    if (raw === undefined) {
        return undefined;
    }
    const version: number = Number(raw);
    if (raw.trim() === '' || !Number.isInteger(version)) {
        throw usageError(`--expected-version pede o número da versão que \`show\` mostrou (recebi "${raw}").`);
    }
    return version;
}

/** The API saves the whole guide, so the fields not given come from the current one, and the version read guards that merge unless the person gave hers. */
export async function guidesEdit(context: CliContext, rawRole: string, guideId: string, options: GuideOptions): Promise<void> {
    const path: string = guidesPath(rawRole, guideId);
    const expected: number | undefined = expectedVersionOf(options.expectedVersion);
    const text: string | undefined = await textOf(context, options);
    if (options.name === undefined && options.description === undefined && text === undefined) {
        throw usageError('Diga o que mudar: --name, --description, --text ou --text-file.');
    }
    const current: Guide = (await call(context, options, { method: 'GET', path })) as Guide;
    const body: Readonly<Record<string, unknown>> = {
        name: options.name ?? current.name,
        description: options.description ?? current.description,
        text: text ?? current.text,
        expectedVersion: expected ?? current.version
    };
    const guide: Guide = (await call(context, options, { method: 'PUT', path, body })) as Guide;
    const done: string = guide.status === 'active' ? 'Guia editado: vale no próximo turno do agente.' : 'Guia editado; segue desligado.';
    printSaved(context, options, guide, done);
}

export async function guidesSwitch(
    context: CliContext,
    rawRole: string,
    guideId: string,
    on: boolean,
    options: GuideOptions
): Promise<void> {
    const path: string = guidesPath(rawRole, guideId, '/status');
    const body: Readonly<Record<string, string>> = { status: on ? 'active' : 'disabled' };
    const guide: Guide = (await call(context, options, { method: 'PATCH', path, body })) as Guide;
    const done: string = on ? 'Guia ligado: o agente volta a abri-lo.' : 'Guia desligado: o agente deixa de abri-lo, sem apagar.';
    printSaved(context, options, guide, done);
}
