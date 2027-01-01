import { clientOf, printJson, printLine, printNotice, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { CliError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { ExitCode } from '../exit-codes.types.js';
import type { ApiResponse } from '../http/nexo-client.js';
import { confirmed } from '../input/confirm.js';
import type { CatalogTool } from './catalog.types.js';
import { terminalSafe } from './terminal-text.js';

/** O resultado de uma ferramenta, o mesmo do `tools/call` do MCP. */
export interface ToolResult {
    readonly content?: readonly ContentItem[];
    readonly structuredContent?: unknown;
    readonly isError?: boolean;
}

interface ContentItem {
    readonly type: string;
    readonly text?: string;
    readonly uri?: string;
    readonly title?: string;
    readonly name?: string;
}

export interface CallOptions extends GlobalOptions {
    readonly yes?: boolean;
    readonly data?: boolean;
}

const EXIT_BY_STATUS: Readonly<Record<number, ExitCode>> = {
    401: EXIT_CODES.unauthenticated,
    403: EXIT_CODES.forbidden,
    404: EXIT_CODES.notFound,
    429: EXIT_CODES.rateLimited
};

function parsed(text: string): unknown {
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return null;
    }
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Readonly<Record<string, unknown>>) : null;
}

function textsOf(result: ToolResult): readonly string[] {
    return (result.content ?? []).flatMap((item: ContentItem) => (item.type === 'text' && item.text !== undefined ? [item.text] : []));
}

/** O token da prévia: no `structuredContent` ou no JSON do texto, em `confirmation.token`, como no MCP. */
export function confirmationTokenOf(result: ToolResult): string | null {
    const candidates: readonly unknown[] = [result.structuredContent, ...textsOf(result).map(parsed)];
    for (const candidate of candidates) {
        const token: unknown = recordOf(recordOf(candidate)?.confirmation)?.token;
        if (typeof token === 'string' && token !== '') {
            return token;
        }
    }
    return null;
}

function withoutToken(text: string): string {
    const value: Readonly<Record<string, unknown>> | null = recordOf(parsed(text));
    if (value === null) {
        return text;
    }
    const { confirmation: _confirmation, ...rest } = value;
    return JSON.stringify(rest, null, 2);
}

function lineOf(item: ContentItem): string {
    if (item.type === 'text') {
        return terminalSafe(withoutToken(item.text ?? ''));
    }
    if (item.type === 'resource_link') {
        return terminalSafe(`${item.title ?? item.name ?? 'link'}: ${item.uri ?? ''}`);
    }
    return JSON.stringify(item);
}

/** Extrai o dado limpo de uma resposta MCP (`structuredContent`, ou último bloco `text` JSON válido), sem o envelope `content`. */
export function unwrappedDataOf(result: ToolResult): unknown {
    if (result.structuredContent !== undefined && result.structuredContent !== null) {
        return result.structuredContent;
    }
    const texts: readonly string[] = textsOf(result);
    for (let index: number = texts.length - 1; index >= 0; index -= 1) {
        const decoded: unknown = parsed(texts[index] ?? '');
        if (decoded !== null) {
            return decoded;
        }
    }
    if (texts.length === 1) {
        return texts[0] ?? '';
    }
    return texts.length === 0 ? (result.structuredContent ?? null) : texts;
}

function printResult(context: CliContext, result: ToolResult, options: CallOptions): void {
    if (options.data === true) {
        printJson(context, unwrappedDataOf(result));
        return;
    }
    if (options.json === true) {
        printJson(context, result);
        return;
    }
    (result.content ?? []).forEach((item: ContentItem) => {
        printLine(context, lineOf(item));
    });
}

function failureOf(result: ToolResult): CliError {
    const text: string = textsOf(result).join('\n');
    const problem: Readonly<Record<string, unknown>> | null = recordOf(parsed(text));
    const status: unknown = problem?.status;
    const exitCode: ExitCode = typeof status === 'number' ? (EXIT_BY_STATUS[status] ?? EXIT_CODES.failure) : EXIT_CODES.failure;
    if (problem === null) {
        return new CliError(text === '' ? 'A ferramenta recusou o pedido.' : terminalSafe(text), exitCode);
    }
    const title: string = typeof problem.title === 'string' ? problem.title : 'A ferramenta recusou o pedido';
    const detail: string = typeof problem.detail === 'string' ? `: ${problem.detail}` : '';
    return new CliError(terminalSafe(`${title}${detail}`), exitCode);
}

async function send(
    context: CliContext,
    tool: CatalogTool,
    input: Readonly<Record<string, unknown>>,
    options: CallOptions
): Promise<ToolResult> {
    const response: ApiResponse = await clientOf(context, sessionOf(context, options)).request({
        method: 'POST',
        path: `/v1/tools/${encodeURIComponent(tool.name)}`,
        ...(tool.server === '' ? {} : { query: { server: tool.server } }),
        body: { input }
    });
    const result: ToolResult = recordOf(response.body) ?? {};
    if (result.isError === true) {
        if (options.json === true) {
            printJson(context, result);
        }
        throw failureOf(result);
    }
    return result;
}

function hasToken(tool: CatalogTool, input: Readonly<Record<string, unknown>>): boolean {
    return tool.confirmation !== null && input[tool.confirmation.field] !== undefined;
}

/** Escrita que pode gravar já na primeira chamada: sem token de prévia, ou com token opcional. */
function writesOnFirstCall(tool: CatalogTool, input: Readonly<Record<string, unknown>>): boolean {
    return tool.kind === 'write' && tool.confirmation?.required !== true && !hasToken(tool, input);
}

async function confirmFirstCall(
    context: CliContext,
    tool: CatalogTool,
    input: Readonly<Record<string, unknown>>,
    options: CallOptions
): Promise<boolean> {
    if (options.yes !== true) {
        const what: string = tool.confirmation === null ? 'grava' : 'pode gravar já ou só devolver a prévia';
        printNotice(context, terminalSafe(`${tool.title ?? tool.name} (${tool.name}) ${what}, com esta entrada:`));
        printNotice(context, JSON.stringify(input, null, 2));
    }
    return confirmed(context, options.yes, 'Seguir?');
}

function shouldShowPreview(options: CallOptions): boolean {
    return options.yes !== true || (options.json !== true && options.data !== true);
}

/**
 * Chama a ferramenta pelo `POST /v1/tools/{name}`, com a mecânica do MCP: escrita que grava direto pede o sim antes;
 * escrita que devolve uma prévia com `confirmation.token` mostra a prévia, pede o sim e chama de novo com o token.
 */
export async function callTool(
    context: CliContext,
    tool: CatalogTool,
    input: Readonly<Record<string, unknown>>,
    options: CallOptions
): Promise<void> {
    if (writesOnFirstCall(tool, input) && !(await confirmFirstCall(context, tool, input, options))) {
        return;
    }
    const first: ToolResult = await send(context, tool, input, options);
    const token: string | null = tool.confirmation === null || hasToken(tool, input) ? null : confirmationTokenOf(first);
    if (token === null || tool.confirmation === null) {
        printResult(context, first, options);
        return;
    }
    if (shouldShowPreview(options)) {
        printResult(context, first, options);
    }
    if (!(await confirmed(context, options.yes, 'Aplicar esta prévia?'))) {
        return;
    }
    const applied: ToolResult = await send(context, tool, { ...input, [tool.confirmation.field]: token }, options);
    printResult(context, applied, options);
}
