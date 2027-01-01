import { clientOf, printJson, printLine, printNotice, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { CliError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { ExitCode } from '../exit-codes.types.js';
import type { ApiResponse } from '../http/nexo-client.js';
import { confirmed } from '../input/confirm.js';
import type { CatalogTool } from './catalog.types.js';
import { terminalSafe } from './terminal-text.js';
import { flagOf } from './tool-options.js';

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
}

interface PendingPreview {
    readonly result: ToolResult;
    readonly field: string;
    readonly token: string;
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

function printResult(context: CliContext, result: ToolResult, json: boolean): void {
    if (json) {
        printJson(context, result);
        return;
    }
    (result.content ?? []).forEach((item: ContentItem) => {
        printLine(context, lineOf(item));
    });
}

function firstText(...values: readonly unknown[]): string | null {
    const found: unknown = values.find((value: unknown) => typeof value === 'string' && value.trim() !== '');
    return typeof found === 'string' ? found : null;
}

function failureHintOf(problem: Readonly<Record<string, unknown>>): string | null {
    const meta: Readonly<Record<string, unknown>> | null = recordOf(problem.meta);
    const field: string | null = firstText(problem.campo, problem.field, meta?.campo, meta?.field);
    const fix: string | null = firstText(problem.comoCorrigir, meta?.comoCorrigir);
    const lines: string[] = [];
    if (field !== null) {
        lines.push(`Campo: ${field}`);
    }
    if (fix !== null) {
        lines.push(`Como corrigir: ${fix}`);
    }
    return lines.length === 0 ? null : terminalSafe(lines.join('\n'));
}

function failureOf(result: ToolResult): CliError {
    const text: string = textsOf(result).join('\n');
    const problem: Readonly<Record<string, unknown>> | null = recordOf(parsed(text)) ?? recordOf(result.structuredContent);
    const status: unknown = problem?.status;
    const exitCode: ExitCode = typeof status === 'number' ? (EXIT_BY_STATUS[status] ?? EXIT_CODES.failure) : EXIT_CODES.failure;
    if (problem === null) {
        return new CliError(text === '' ? 'A ferramenta recusou o pedido.' : terminalSafe(text), exitCode);
    }
    const title: string = typeof problem.title === 'string' ? problem.title : 'A ferramenta recusou o pedido';
    const detail: string = typeof problem.detail === 'string' ? `: ${problem.detail}` : '';
    return new CliError(terminalSafe(`${title}${detail}`), exitCode, failureHintOf(problem));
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
    if (tool.confirmation === null) {
        return false;
    }
    const value: unknown = input[tool.confirmation.field];
    return typeof value === 'string' ? value.trim() !== '' : value !== undefined && value !== null;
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

function previewConfirmNotice(field: string, token: string): string {
    const flag: string | null = flagOf(field);
    const how: string = flag === null ? `o campo ${field} = ${token}` : `${flag} ${token} (campo ${field})`;
    return terminalSafe(`Mostre a prévia à pessoa e, depois do sim dela, rode de novo com ${how}.`);
}

async function applyPreview(
    context: CliContext,
    tool: CatalogTool,
    input: Readonly<Record<string, unknown>>,
    preview: PendingPreview,
    options: CallOptions
): Promise<void> {
    if (context.stdin.isTTY !== true) {
        printResult(context, preview.result, options.json === true);
        printNotice(context, previewConfirmNotice(preview.field, preview.token));
        return;
    }
    if (options.json !== true || options.yes !== true) {
        printResult(context, preview.result, options.json === true);
    }
    if (!(await confirmed(context, options.yes, 'Aplicar esta prévia?'))) {
        return;
    }
    const applied: ToolResult = await send(context, tool, { ...input, [preview.field]: preview.token }, options);
    printResult(context, applied, options.json === true);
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
        printResult(context, first, options.json === true);
        return;
    }
    await applyPreview(context, tool, input, { result: first, field: tool.confirmation.field, token }, options);
}
