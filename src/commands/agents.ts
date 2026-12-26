import { clientOf, printJson, printLine, printNotice, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { usageError } from '../errors.js';
import type { ApiResponse, HttpMethod } from '../http/nexo-client.js';
import { confirmed } from '../input/confirm.js';

export interface AgentsOptions extends GlobalOptions {
    readonly day?: readonly string[];
    readonly company?: boolean;
    readonly yes?: boolean;
}

interface Preview {
    readonly changes: readonly string[];
    readonly confirmation: { readonly token: string };
}

interface Range {
    readonly start: string;
    readonly end: string;
}

interface Day {
    readonly weekday: number;
    readonly ranges: readonly Range[];
}

interface HoursView {
    readonly source: 'user' | 'company';
    readonly days: readonly Day[];
}

interface HoursPreview extends Preview {
    readonly before: HoursView;
    readonly after: HoursView;
}

const WEEKDAYS: readonly string[] = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];

async function call(context: CliContext, options: GlobalOptions, method: HttpMethod, path: string, body?: unknown): Promise<unknown> {
    const response: ApiResponse = await clientOf(context, sessionOf(context, options)).request({
        method,
        path,
        ...(body === undefined ? {} : { body })
    });
    return response.body;
}

/** Shows what changes and asks for the yes; returns the token to save, or null when nothing is to be saved. */
async function decide(context: CliContext, preview: Preview, options: GlobalOptions & { readonly yes?: boolean }): Promise<string | null> {
    if (preview.changes.length === 0) {
        if (options.json !== true) {
            printLine(context, 'Já está assim; nada a mudar.');
        }
        return null;
    }
    if (options.json !== true) {
        printLine(context, 'O que muda:');
        preview.changes.forEach((change: string) => {
            printLine(context, `  - ${change}`);
        });
    }
    if (options.json === true && options.yes !== true) {
        return null;
    }
    if (!(await confirmed(context, options.yes, 'Salvar?'))) {
        printNotice(context, 'Nada foi salvo.');
        return null;
    }
    return preview.confirmation.token;
}

/** With --json the stdout is one JSON: the changes, whether it saved, and the saved result. */
function printOutcome(context: CliContext, preview: Preview, saved: unknown): void {
    printJson(context, { changes: preview.changes, saved: saved !== null, ...(saved === null ? {} : { result: saved }) });
}

function parseClock(raw: string, day: string): string {
    if (!/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/u.test(raw)) {
        throw usageError(`Horário "${raw}" em "${day}" não vale: use HH:mm, como 09:00.`);
    }
    return raw;
}

function dayName(raw: string): string {
    return raw.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

function weekdaysOf(raw: string, entry: string): readonly number[] {
    const names: string[] = raw.split('-').map(dayName);
    const start: number = WEEKDAYS.indexOf(names[0] ?? '');
    const end: number = names.length === 1 ? start : WEEKDAYS.indexOf(names[1] ?? '');
    if (names.length > 2 || start < 0 || end < start) {
        throw usageError(`Dia "${raw}" em "${entry}" não vale: use ${WEEKDAYS.join(', ')} ou uma sequência como seg-sex.`);
    }
    return Array.from({ length: end - start + 1 }, (_: unknown, index: number): number => start + index + 1);
}

function rangeOf(raw: string, entry: string): Range {
    const clocks: string[] = raw.split('-').map((clock: string): string => clock.trim());
    if (clocks.length !== 2) {
        throw usageError(`Faixa "${raw}" em "${entry}" não vale: use HH:mm-HH:mm, como 09:00-12:00.`);
    }
    return { start: parseClock(clocks[0] ?? '', entry), end: parseClock(clocks[1] ?? '', entry) };
}

function daysOf(entries: readonly string[]): readonly Day[] {
    const days: Map<number, Range[]> = new Map();
    for (const entry of entries) {
        const parts: string[] = entry.split('=');
        if (parts.length !== 2) {
            throw usageError(`"${entry}" não vale: use --day seg-sex=09:00-12:00,14:00-18:00.`);
        }
        const ranges: Range[] = (parts[1] ?? '').split(',').map((range: string): Range => rangeOf(range, entry));
        weekdaysOf(parts[0] ?? '', entry).forEach((weekday: number) => {
            days.set(weekday, [...(days.get(weekday) ?? []), ...ranges]);
        });
    }
    return [...days.entries()].sort(([a], [b]) => a - b).map(([weekday, ranges]): Day => ({ weekday, ranges }));
}

function hoursText(view: HoursView, seller?: string): string[] {
    const lines: string[] = view.days.map(
        (day: Day): string =>
            `  ${WEEKDAYS[day.weekday - 1] ?? String(day.weekday)}: ${day.ranges.map((range: Range): string => `${range.start}-${range.end}`).join(', ')}`
    );
    const whose: string = seller === undefined ? 'o seu próprio' : 'o próprio dele';
    const owner: string = seller === undefined ? '' : ` do vendedor ${seller}`;
    return [`Horário de reunião${owner} (${view.source === 'user' ? whose : 'o da empresa'}):`, ...lines];
}

async function showHours(context: CliContext, seller: string | undefined, options: AgentsOptions): Promise<void> {
    const path: string = seller === undefined ? '/v1/me/meeting-hours' : `/v1/users/${encodeURIComponent(seller)}/meeting-hours`;
    const view: HoursView = (await call(context, options, 'GET', path)) as HoursView;
    if (options.json === true) {
        printJson(context, view);
        return;
    }
    hoursText(view, seller).forEach((line: string) => {
        printLine(context, line);
    });
}

async function changeHours(context: CliContext, options: AgentsOptions): Promise<void> {
    const body: { readonly days: readonly Day[] | null } = { days: options.company === true ? null : daysOf(options.day ?? []) };
    const preview: HoursPreview = (await call(context, options, 'POST', '/v1/me/meeting-hours/preview', body)) as HoursPreview;
    const token: string | null = await decide(context, preview, options);
    const saved: HoursView | null =
        token === null
            ? null
            : ((await call(context, options, 'PUT', '/v1/me/meeting-hours', { ...body, confirmationToken: token })) as HoursView);
    if (options.json === true) {
        printOutcome(context, preview, saved);
        return;
    }
    if (saved !== null) {
        printLine(context, 'Salvo.');
        hoursText(saved).forEach((line: string) => {
            printLine(context, line);
        });
    }
}

function checkHoursFlags(seller: string | undefined, options: AgentsOptions): void {
    if (seller !== undefined) {
        throw usageError(
            'Cada vendedor muda o próprio horário de reunião; o horário de outra pessoa só se lê.',
            'Peça a ela para rodar `nexo agents hours --day ...` com o login dela.'
        );
    }
    if (options.day !== undefined && options.company === true) {
        throw usageError('Escolha --day (horário próprio) ou --company (volta ao da empresa), não os dois.');
    }
}

export async function agentsHours(context: CliContext, seller: string | undefined, options: AgentsOptions): Promise<void> {
    if (options.day === undefined && options.company !== true) {
        await showHours(context, seller, options);
        return;
    }
    checkHoursFlags(seller, options);
    await changeHours(context, options);
}
