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
    readonly data?: boolean;
    readonly inputOnly?: boolean;
}

type JsonRecord = Readonly<Record<string, unknown>>;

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

function recordOf(value: unknown): JsonRecord | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonRecord) : null;
}

function nonEmptyText(value: unknown): value is string {
    return typeof value === 'string' && value.trim() !== '';
}

function textsOf(result: ToolResult): readonly string[] {
    return (result.content ?? []).flatMap((item: ContentItem) => (item.type === 'text' && item.text !== undefined ? [item.text] : []));
}

/** O token da prévia: no `structuredContent` ou no JSON do texto, em `confirmation.token`, como no MCP. */
export function confirmationTokenOf(result: ToolResult): string | null {
    const candidates: readonly unknown[] = [result.structuredContent, ...textsOf(result).map(parsed)];
    for (const candidate of candidates) {
        const token: unknown = recordOf(recordOf(candidate)?.confirmation)?.token;
        if (nonEmptyText(token)) {
            return token;
        }
    }
    return null;
}

function withoutConfirmation(value: unknown): unknown {
    const record: JsonRecord | null = recordOf(value);
    if (record === null) {
        return value;
    }
    const { confirmation: _confirmation, ...rest } = record;
    return rest;
}

function withoutToken(text: string): string {
    const value: JsonRecord | null = recordOf(parsed(text));
    return value === null ? text : JSON.stringify(withoutConfirmation(value), null, 2);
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

function textLinesOf(result: ToolResult): readonly string[] {
    const items: readonly ContentItem[] = (result.content ?? []).filter(
        (item: ContentItem) => item.type !== 'text' || nonEmptyText(item.text)
    );
    if (items.length > 0) {
        return items.map(lineOf);
    }
    if (result.structuredContent !== undefined) {
        return [terminalSafe(JSON.stringify(withoutConfirmation(result.structuredContent), null, 2))];
    }
    return [];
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
    textLinesOf(result).forEach((line: string) => {
        printLine(context, line);
    });
}

function firstText(...values: readonly unknown[]): string | null {
    return values.find(nonEmptyText) ?? null;
}

function fieldOf(record: JsonRecord | null): string | null {
    const meta: JsonRecord | null = recordOf(record?.meta);
    return firstText(record?.campo, record?.field, meta?.campo, meta?.field);
}

function fixOf(record: JsonRecord | null): string | null {
    const meta: JsonRecord | null = recordOf(record?.meta);
    return firstText(record?.comoCorrigir, meta?.comoCorrigir);
}

function failureHintOf(content: JsonRecord | null, structured: JsonRecord | null): string | null {
    const field: string | null = firstText(fieldOf(content), fieldOf(structured));
    const fix: string | null = firstText(fixOf(content), fixOf(structured));
    const lines: string[] = [];
    if (field !== null) {
        lines.push(`Campo: ${field}`);
    }
    if (fix !== null) {
        lines.push(`Como corrigir: ${fix}`);
    }
    return lines.length === 0 ? null : terminalSafe(lines.join('\n'));
}

function failureMessageOf(content: JsonRecord | null, structured: JsonRecord | null, plainText: string): string {
    const title: string | null = firstText(content?.title, structured?.title);
    const detail: string | null = firstText(content?.detail, structured?.detail);
    if (title !== null) {
        return terminalSafe(detail === null ? title : `${title}: ${detail}`);
    }
    if (detail !== null) {
        return terminalSafe(`A ferramenta recusou o pedido: ${detail}`);
    }
    return content === null && nonEmptyText(plainText) ? terminalSafe(plainText) : 'A ferramenta recusou o pedido.';
}

function failureOf(result: ToolResult): CliError {
    const text: string = textsOf(result).join('\n');
    const content: JsonRecord | null = recordOf(parsed(text));
    const structured: JsonRecord | null = recordOf(result.structuredContent);
    const status: unknown = typeof content?.status === 'number' ? content.status : structured?.status;
    const exitCode: ExitCode = typeof status === 'number' ? (EXIT_BY_STATUS[status] ?? EXIT_CODES.failure) : EXIT_CODES.failure;
    return new CliError(failureMessageOf(content, structured, text), exitCode, failureHintOf(content, structured));
}

async function send(context: CliContext, tool: CatalogTool, input: JsonRecord, options: CallOptions): Promise<ToolResult> {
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

function hasToken(tool: CatalogTool, input: JsonRecord): boolean {
    return tool.confirmation !== null && nonEmptyText(input[tool.confirmation.field]);
}

/** Escrita que pode gravar já na primeira chamada: sem token de prévia, ou com token opcional. */
function writesOnFirstCall(tool: CatalogTool, input: JsonRecord): boolean {
    return tool.kind === 'write' && tool.confirmation?.required !== true && !hasToken(tool, input);
}

async function confirmFirstCall(context: CliContext, tool: CatalogTool, input: JsonRecord, options: CallOptions): Promise<boolean> {
    if (options.yes !== true) {
        const what: string = tool.confirmation === null ? 'grava' : 'pode gravar já ou só devolver a prévia';
        printNotice(context, terminalSafe(`${tool.title ?? tool.name} (${tool.name}) ${what}, com esta entrada:`));
        printNotice(context, JSON.stringify(input, null, 2));
    }
    return confirmed(context, options.yes, 'Seguir?');
}

function isTerminal(stream: unknown): boolean {
    return (stream as { readonly isTTY?: boolean }).isTTY === true;
}

function canSeePreview(context: CliContext): boolean {
    return [context.stdin, context.stdout, context.stderr].every(isTerminal);
}

function previewConfirmNotice(field: string, token: string, inputOnly: boolean): string {
    const flag: string | null = inputOnly ? null : flagOf(field);
    const jsonEntry: string = `${JSON.stringify(field)}: ${JSON.stringify(token)}`;
    const how: string = flag === null ? `${jsonEntry} no JSON do --input` : `${flag} ${token} (campo ${field})`;
    return terminalSafe(`Mostre a prévia à pessoa e, depois do sim dela, rode de novo com ${how}.`);
}

function showInteractivePreview(context: CliContext, result: ToolResult, options: CallOptions): void {
    if ((options.json === true || options.data === true) && options.yes === true) {
        textLinesOf(result).forEach((line: string) => {
            printNotice(context, line);
        });
        return;
    }
    printResult(context, result, options);
}

async function applyPreview(
    context: CliContext,
    tool: CatalogTool,
    input: JsonRecord,
    preview: PendingPreview,
    options: CallOptions
): Promise<void> {
    if (!canSeePreview(context)) {
        printResult(context, preview.result, options);
        printNotice(context, previewConfirmNotice(preview.field, preview.token, options.inputOnly === true));
        return;
    }
    showInteractivePreview(context, preview.result, options);
    if (!(await confirmed(context, options.yes, 'Aplicar esta prévia?'))) {
        return;
    }
    const applied: ToolResult = await send(context, tool, { ...input, [preview.field]: preview.token }, options);
    printResult(context, applied, options);
}

/**
 * Chama a ferramenta pelo `POST /v1/tools/{name}`, com a mecânica do MCP: escrita que grava direto pede o sim antes;
 * escrita que devolve uma prévia com `confirmation.token` mostra a prévia, pede o sim e chama de novo com o token.
 */
export async function callTool(context: CliContext, tool: CatalogTool, input: JsonRecord, options: CallOptions): Promise<void> {
    if (writesOnFirstCall(tool, input) && !(await confirmFirstCall(context, tool, input, options))) {
        return;
    }
    const first: ToolResult = await send(context, tool, input, options);
    const token: string | null = hasToken(tool, input) ? null : confirmationTokenOf(first);
    if (token === null) {
        printResult(context, first, options);
        return;
    }
    if (tool.confirmation === null) {
        printResult(context, first, options);
        if (options.json !== true && options.data !== true) {
            printNotice(context, terminalSafe(`Token da prévia para confirmar depois do sim da pessoa: ${token}`));
        }
        return;
    }
    await applyPreview(context, tool, input, { result: first, field: tool.confirmation.field, token }, options);
}
