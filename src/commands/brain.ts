import { clientOf, printJson, printLine, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { CliError, usageError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { ApiResponse, HttpMethod } from '../http/nexo-client.js';
import { NexoApiError } from '../http/problem.js';
import { readTextOption } from '../input/read-input.js';

export type ClaimKind = 'norm' | 'fact' | 'manner';
export type ClaimLevel = 'company' | 'area' | 'team' | 'person';
export type ClaimAudience = 'internal' | 'external';
export type ClaimOrigin = 'human' | 'source' | 'inferred_team' | 'inferred_customer';
export type ClaimStatus = 'active' | 'disabled' | 'superseded' | 'expired' | 'erased';
export type ClaimPin = 'auto' | 'always' | 'never';
export type ClaimSubjectType = 'company' | 'account' | 'contact' | 'user';

export interface BrainListOptions extends GlobalOptions {
    readonly kind?: string;
    readonly level?: string;
    readonly scope?: string;
    readonly origin?: string;
    readonly audience?: string;
    readonly status?: string;
    readonly subjectType?: string;
    readonly subjectId?: string;
    readonly limit?: string;
}

export interface BrainRuleOptions {
    readonly ruleSubject?: string;
    readonly ruleCondition?: string;
    readonly ruleLimit?: string;
    readonly ruleException?: string;
    readonly ruleApprover?: string;
}

export interface BrainCreateOptions extends GlobalOptions, BrainRuleOptions {
    readonly kind?: string;
    readonly level?: string;
    readonly scope?: string;
    readonly subjectType?: string;
    readonly subjectId?: string;
    readonly taskScope?: string;
    readonly external?: boolean;
    readonly title?: string;
    readonly text?: string;
    readonly textFile?: string;
    readonly topic?: readonly string[];
    readonly pin?: string;
    readonly validUntil?: string;
}

export interface BrainEditOptions extends GlobalOptions, BrainRuleOptions {
    readonly expectedVersion?: string;
    readonly title?: string;
    readonly clearTitle?: boolean;
    readonly text?: string;
    readonly textFile?: string;
    readonly topic?: readonly string[];
    readonly clearTopics?: boolean;
    readonly clearRule?: boolean;
    readonly pin?: string;
    readonly validUntil?: string;
    readonly clearValidUntil?: boolean;
    readonly status?: string;
}

export interface BrainExternalOptions extends GlobalOptions {
    readonly expectedVersion?: string;
}

export interface BrainUndoOptions extends GlobalOptions {
    readonly expectedVersion?: string;
    readonly revision?: string;
    readonly consolidationRun?: string;
}

interface ClaimRule {
    readonly subject: string | null;
    readonly condition: string | null;
    readonly limit: string | null;
    readonly exception: string | null;
    readonly approver: string | null;
}

interface BrainClaimView {
    readonly id: string;
    readonly subjectType: ClaimSubjectType;
    readonly subjectId: string | null;
    readonly kind: ClaimKind;
    readonly level: ClaimLevel;
    readonly scopeId: string | null;
    readonly scopeName: string | null;
    readonly taskScope: string | null;
    readonly audience: ClaimAudience;
    readonly origin: ClaimOrigin;
    readonly externalPublishedVersion: number | null;
    readonly externalPublished: boolean;
    readonly title: string | null;
    readonly text: string;
    readonly topics: readonly string[];
    readonly rule: ClaimRule | null;
    readonly status: ClaimStatus;
    readonly pin: ClaimPin;
    readonly supersededByClaimId: string | null;
    readonly validUntil: string | null;
    readonly version: number;
    readonly createdByUserId: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
}

interface BrainClaimSourceView {
    readonly id: string;
    readonly claimId: string;
    readonly claimVersion: number;
    readonly sourceKind: string;
    readonly stance: string;
    readonly materialVersionId: string | null;
    readonly pageIndex: number | null;
    readonly pageLabel: string | null;
    readonly webPageId: string | null;
    readonly conversationChannel: string | null;
    readonly conversationId: string | null;
    readonly excerpt: string | null;
    readonly answeredByUserId: string | null;
    readonly occurredAt: string | null;
    readonly createdAt: string;
}

interface BrainClaimRevisionView {
    readonly id: string;
    readonly claimId: string;
    readonly version: number;
    readonly event: string;
    readonly actorType: string;
    readonly actorUserId: string | null;
    readonly consolidationRunId: string | null;
    readonly title: string | null;
    readonly text: string | null;
    readonly audience: ClaimAudience;
    readonly status: ClaimStatus;
    readonly rule: ClaimRule | null;
    readonly reason: string | null;
    readonly createdAt: string;
}

interface BrainClaimDetailView {
    readonly claim: BrainClaimView;
    readonly sources: readonly BrainClaimSourceView[];
    readonly revisions: readonly BrainClaimRevisionView[];
}

interface BrainClaimsListView {
    readonly items: readonly BrainClaimView[];
}

interface BrainClaimUndoView {
    readonly claim: BrainClaimView;
    readonly restoredClaimIds: readonly string[];
}

interface BrainIndexScopeView {
    readonly id: string | null;
    readonly name: string | null;
    readonly claimCount: number;
    readonly normCount: number;
    readonly factCount: number;
    readonly mannerCount: number;
    readonly externalCount: number;
}

interface BrainIndexEntryView {
    readonly id: string;
    readonly title: string | null;
    readonly kind: ClaimKind;
    readonly level: ClaimLevel;
    readonly scopeId: string | null;
    readonly scopeName: string | null;
    readonly origin: ClaimOrigin;
    readonly audience: ClaimAudience;
    readonly externalPublished: boolean;
    readonly status: ClaimStatus;
    readonly version: number;
    readonly updatedAt: string;
}

interface BrainIndexView {
    readonly company: BrainIndexScopeView;
    readonly areas: readonly BrainIndexScopeView[];
    readonly teams: readonly BrainIndexScopeView[];
    readonly person: BrainIndexScopeView;
    readonly noticesCount: number;
    readonly claims: readonly BrainIndexEntryView[];
}

interface BrainNoticeView {
    readonly id: string;
    readonly claimId: string;
    readonly claimVersion: number;
    readonly summary: string;
    readonly occurredAt: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly claim: BrainClaimView;
}

interface BrainNoticesView {
    readonly items: readonly BrainNoticeView[];
}

interface BrainRequest {
    readonly method: HttpMethod;
    readonly path: string;
    readonly query?: Readonly<Record<string, string>>;
    readonly body?: unknown;
}

const CLAIMS_PATH: string = '/v1/brain/claims';

const KIND_LABELS: Readonly<Record<string, string>> = { norm: 'norma', fact: 'fato', manner: 'preferência' };
const LEVEL_LABELS: Readonly<Record<string, string>> = { company: 'empresa', area: 'área', team: 'time', person: 'pessoal' };
const ORIGIN_LABELS: Readonly<Record<string, string>> = {
    human: 'humano',
    source: 'fonte',
    inferred_team: 'inferido (time)',
    inferred_customer: 'inferido (cliente)'
};
const STATUS_LABELS: Readonly<Record<string, string>> = {
    active: 'ativa',
    disabled: 'desligada',
    superseded: 'substituída',
    expired: 'vencida',
    erased: 'apagada'
};
const SUBJECT_LABELS: Readonly<Record<string, string>> = { company: 'empresa', account: 'conta', contact: 'contato', user: 'usuário' };

function claimPath(claimId: string, suffix: string = ''): string {
    return `${CLAIMS_PATH}/${encodeURIComponent(claimId)}${suffix}`;
}

async function call(context: CliContext, options: GlobalOptions, request: BrainRequest): Promise<unknown> {
    const response: ApiResponse = await clientOf(context, sessionOf(context, options)).request(request);
    return response.body;
}

function positiveIntOf(raw: string | undefined, flag: string, hint: string | null = null): number {
    if (raw === undefined) {
        throw usageError(`Falta ${flag}.`, hint);
    }
    const parsed: number = Number(raw);
    if (raw.trim() === '' || !Number.isInteger(parsed) || parsed < 1) {
        throw usageError(`${flag} pede um número inteiro a partir de 1 (recebi "${raw}").`, hint);
    }
    return parsed;
}

function expectedVersionOf(raw: string | undefined): number {
    return positiveIntOf(raw, '--expected-version <n>', 'Veja a versão atual em `nexo brain show <id>`.');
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

function ruleInputOf(options: BrainRuleOptions): Record<string, unknown> | undefined {
    const rule: Record<string, unknown> = definedEntries([
        ['subject', options.ruleSubject],
        ['condition', options.ruleCondition],
        ['limit', options.ruleLimit],
        ['exception', options.ruleException],
        ['approver', options.ruleApprover]
    ]);
    return Object.keys(rule).length === 0 ? undefined : rule;
}

function audienceLabelOf(claim: { readonly audience: ClaimAudience; readonly externalPublished: boolean }): string {
    if (claim.externalPublished) {
        return 'para clientes';
    }
    return claim.audience === 'external' ? 'externo (não publicado)' : 'interno';
}

function placeLabelOf(item: { readonly level: ClaimLevel; readonly scopeName: string | null; readonly scopeId: string | null }): string {
    const level: string = LEVEL_LABELS[item.level] ?? item.level;
    const scope: string | null = item.scopeName ?? (item.level === 'area' || item.level === 'team' ? item.scopeId : null);
    return scope === null ? level : `${level}: ${scope}`;
}

function scopeCountsLine(label: string, scope: BrainIndexScopeView): string {
    const parts: readonly string[] = [
        `${String(scope.normCount)} normas`,
        `${String(scope.factCount)} fatos`,
        `${String(scope.mannerCount)} preferências`
    ];
    const external: string = scope.externalCount > 0 ? `, ${String(scope.externalCount)} para clientes` : '';
    return `${label}: ${String(scope.claimCount)} afirmações (${parts.join(', ')}${external})`;
}

function printNamedScopes(context: CliContext, heading: string, scopes: readonly BrainIndexScopeView[]): void {
    if (scopes.length === 0) {
        return;
    }
    printLine(context, heading);
    for (const scope of scopes) {
        const label: string = `  ${scope.id ?? ''}  ${scope.name ?? '(sem nome)'}`;
        printLine(context, scopeCountsLine(label, scope));
    }
}

function printIndexEntry(context: CliContext, entry: BrainIndexEntryView): void {
    const kind: string = KIND_LABELS[entry.kind] ?? entry.kind;
    const place: string = placeLabelOf(entry);
    const audience: string = audienceLabelOf(entry);
    const title: string = entry.title ?? '(sem título)';
    printLine(context, `  ${entry.id}  [${kind}, ${place}, ${audience}, v${String(entry.version)}]  ${title}`);
}

function printRule(context: CliContext, rule: ClaimRule | null): void {
    if (rule === null) {
        return;
    }
    const fields: readonly (readonly [string, string | null])[] = [
        ['assunto', rule.subject],
        ['condição', rule.condition],
        ['limite', rule.limit],
        ['exceção', rule.exception],
        ['aprovador', rule.approver]
    ];
    const filled: readonly string[] = fields.flatMap(([label, value]: readonly [string, string | null]) =>
        value === null ? [] : [`${label}: ${value}`]
    );
    if (filled.length > 0) {
        printLine(context, `  regra: ${filled.join(' | ')}`);
    }
}

function printClaimSummary(context: CliContext, claim: BrainClaimView): void {
    const kind: string = KIND_LABELS[claim.kind] ?? claim.kind;
    const place: string = placeLabelOf(claim);
    const status: string = STATUS_LABELS[claim.status] ?? claim.status;
    const origin: string = ORIGIN_LABELS[claim.origin] ?? claim.origin;
    const audience: string = audienceLabelOf(claim);
    const title: string = claim.title === null ? '' : `  ${claim.title}`;
    printLine(context, `${claim.id}  [${kind}, ${place}, ${status}, ${origin}, ${audience}, v${String(claim.version)}]${title}`);
    printLine(context, `  ${claim.text}`);
    printRule(context, claim.rule);
}

function printClaimMeta(context: CliContext, claim: BrainClaimView): void {
    const subject: string = SUBJECT_LABELS[claim.subjectType] ?? claim.subjectType;
    const subjectLine: string = claim.subjectId === null ? subject : `${subject} (${claim.subjectId})`;
    printLine(context, `  sujeito: ${subjectLine} | fixação: ${claim.pin}`);
    if (claim.taskScope !== null) {
        printLine(context, `  recorte: ${claim.taskScope}`);
    }
    if (claim.topics.length > 0) {
        printLine(context, `  tópicos: ${claim.topics.join(', ')}`);
    }
    if (claim.validUntil !== null) {
        printLine(context, `  válida até: ${claim.validUntil}`);
    }
    if (claim.supersededByClaimId !== null) {
        printLine(context, `  substituída por: ${claim.supersededByClaimId}`);
    }
}

function printSources(context: CliContext, sources: readonly BrainClaimSourceView[]): void {
    if (sources.length === 0) {
        return;
    }
    printLine(context, '');
    printLine(context, `Fontes (${String(sources.length)}):`);
    for (const source of sources) {
        const excerpt: string = source.excerpt === null ? '' : ` — ${source.excerpt}`;
        printLine(context, `  ${source.id}  [${source.sourceKind}, ${source.stance}, v${String(source.claimVersion)}]${excerpt}`);
    }
}

function printRevisions(context: CliContext, revisions: readonly BrainClaimRevisionView[]): void {
    if (revisions.length === 0) {
        return;
    }
    printLine(context, '');
    printLine(context, `Histórico (${String(revisions.length)}):`);
    for (const revision of revisions) {
        const run: string = revision.consolidationRunId === null ? '' : ` rodada:${revision.consolidationRunId}`;
        const reason: string = revision.reason === null ? '' : ` (${revision.reason})`;
        printLine(
            context,
            `  ${revision.id}  v${String(revision.version)}  ${revision.event}  [${revision.actorType}, ${revision.status}, ${revision.audience}]${run}${reason}  ${revision.createdAt}`
        );
    }
}

function printSaved(context: CliContext, options: GlobalOptions, claim: BrainClaimView, done: string): void {
    if (options.json === true) {
        printJson(context, claim);
        return;
    }
    printLine(context, done);
    printClaimSummary(context, claim);
}

/** Shows the structured index of the Cérebro in the authenticated actor's reach (`GET /v1/brain/index`). */
export async function brainIndex(context: CliContext, options: GlobalOptions): Promise<void> {
    const index: BrainIndexView = (await call(context, options, { method: 'GET', path: '/v1/brain/index' })) as BrainIndexView;
    if (options.json === true) {
        printJson(context, index);
        return;
    }
    printLine(context, scopeCountsLine('Empresa', index.company));
    printNamedScopes(context, 'Áreas:', index.areas);
    printNamedScopes(context, 'Times:', index.teams);
    printLine(context, scopeCountsLine('Pessoal', index.person));
    const noticesNote: string = index.noticesCount > 0 ? ' (veja com `nexo brain notices`)' : '';
    printLine(context, `Avisos de conflito: ${String(index.noticesCount)}${noticesNote}`);
    if (index.claims.length === 0) {
        printLine(context, 'Nenhuma afirmação ativa.');
        return;
    }
    printLine(context, `Afirmações ativas (${String(index.claims.length)}):`);
    index.claims.forEach((entry: BrainIndexEntryView) => {
        printIndexEntry(context, entry);
    });
}

function listQueryOf(search: string | undefined, options: BrainListOptions): Record<string, string> {
    const trimmed: string | undefined = search !== undefined && search.trim() !== '' ? search.trim() : undefined;
    const limit: string | undefined = options.limit === undefined ? undefined : String(positiveIntOf(options.limit, '--limit <n>'));
    return definedEntries([
        ['q', trimmed],
        ['kind', options.kind],
        ['level', options.level],
        ['scopeId', options.scope],
        ['origin', options.origin],
        ['audience', options.audience],
        ['status', options.status],
        ['subjectType', options.subjectType],
        ['subjectId', options.subjectId],
        ['limit', limit]
    ]) as Record<string, string>;
}

/** Lists or hybrid-searches claims in the actor's reach without local filtering (`GET /v1/brain/claims`). */
export async function brainList(context: CliContext, search: string | undefined, options: BrainListOptions): Promise<void> {
    const query: Record<string, string> = listQueryOf(search, options);
    const list: BrainClaimsListView = (await call(context, options, { method: 'GET', path: CLAIMS_PATH, query })) as BrainClaimsListView;
    if (options.json === true) {
        printJson(context, list);
        return;
    }
    if (list.items.length === 0) {
        printLine(context, 'Nenhuma afirmação.');
        return;
    }
    list.items.forEach((claim: BrainClaimView) => {
        printClaimSummary(context, claim);
    });
}

/** Reads one claim with its sources and revision history (`GET /v1/brain/claims/:id`). */
export async function brainShow(context: CliContext, claimId: string, options: GlobalOptions): Promise<void> {
    const detail: BrainClaimDetailView = (await call(context, options, {
        method: 'GET',
        path: claimPath(claimId)
    })) as BrainClaimDetailView;
    if (options.json === true) {
        printJson(context, detail);
        return;
    }
    printClaimSummary(context, detail.claim);
    printClaimMeta(context, detail.claim);
    printSources(context, detail.sources);
    printRevisions(context, detail.revisions);
}

/** Publishes or revokes one version of a claim (`POST /v1/brain/claims/:id/external`). */
async function setExternal(
    context: CliContext,
    options: GlobalOptions,
    claimId: string,
    publish: boolean,
    expectedVersion: number
): Promise<BrainClaimView> {
    return (await call(context, options, {
        method: 'POST',
        path: claimPath(claimId, '/external'),
        body: { publish, expectedVersion }
    })) as BrainClaimView;
}

/** The same command line the person can paste: it keeps the profile chosen in this call. */
function commandLine(options: GlobalOptions, command: string): string {
    return options.profile === undefined ? `nexo ${command}` : `nexo --profile ${JSON.stringify(options.profile)} ${command}`;
}

/**
 * A failed publication does not say what is stored: the API may have published before the connection dropped, or someone
 * may have edited the claim in between. So the way out is to look before publishing again.
 */
function unconfirmed(options: GlobalOptions, claimId: string, error: unknown): CliError {
    const show: string = commandLine(options, `brain show ${claimId}`);
    const publish: string = commandLine(options, `brain publish ${claimId} --expected-version <versão atual>`);
    const wayOut: string = `Não crie de novo. Confira o texto, a versão e se já está publicada com \`${show}\`; se ainda estiver interna, publique com \`${publish}\`.`;
    if (error instanceof CliError) {
        return new CliError(error.message, error.exitCode, error.hint === null ? wayOut : `${error.hint}\n${wayOut}`);
    }
    return new CliError(error instanceof Error ? error.message : String(error), EXIT_CODES.failure, wayOut);
}

/** Publishes the claim just created; when that fails, what was created still goes out, with how to go on. */
async function publishCreated(context: CliContext, options: GlobalOptions, claim: BrainClaimView): Promise<BrainClaimView> {
    try {
        return await setExternal(context, options, claim.id, true, claim.version);
    } catch (error: unknown) {
        if (options.json !== true) {
            printLine(context, `Afirmação criada (${claim.id}), mas a publicação para clientes não foi confirmada.`);
            throw unconfirmed(options, claim.id, error);
        }
        printJson(context, claim);
        throw error instanceof NexoApiError ? error : unconfirmed(options, claim.id, error);
    }
}

/** Creates a claim with immediate effect (`POST /v1/brain/claims`), always internal; `--external` publishes it next, as its own step. */
export async function brainCreate(context: CliContext, options: BrainCreateOptions): Promise<void> {
    const text: string | undefined = await readTextOption(context.stdin, options);
    if (options.kind === undefined || options.level === undefined || text === undefined || text.trim() === '') {
        throw usageError('Diga o tipo (--kind), a camada (--level) e o texto (--text ou --text-file).');
    }
    if (options.external === true && options.level !== 'company') {
        throw usageError('Só afirmação da empresa pode ser publicada para clientes: use --external com --level company.');
    }
    const topics: readonly string[] | undefined = options.topic !== undefined && options.topic.length > 0 ? options.topic : undefined;
    const body: Record<string, unknown> = definedEntries([
        ['kind', options.kind],
        ['level', options.level],
        ['scopeId', options.scope],
        ['subjectType', options.subjectType],
        ['subjectId', options.subjectId],
        ['taskScope', options.taskScope],
        ['title', options.title],
        ['text', text],
        ['topics', topics],
        ['rule', ruleInputOf(options)],
        ['pin', options.pin],
        ['validUntil', options.validUntil]
    ]);
    const claim: BrainClaimView = (await call(context, options, { method: 'POST', path: CLAIMS_PATH, body })) as BrainClaimView;
    if (options.external !== true) {
        printSaved(context, options, claim, 'Afirmação criada; já está em vigor.');
        return;
    }
    const published: BrainClaimView = await publishCreated(context, options, claim);
    printSaved(context, options, published, 'Afirmação criada e publicada para clientes; já está em vigor.');
}

function assertNoClearConflicts(options: BrainEditOptions, rule: Record<string, unknown> | undefined): void {
    const topicsGiven: boolean = options.topic !== undefined && options.topic.length > 0;
    const conflicts: readonly (readonly [boolean, string])[] = [
        [options.title !== undefined && options.clearTitle === true, 'Escolha --title ou --clear-title, não os dois.'],
        [topicsGiven && options.clearTopics === true, 'Escolha --topic ou --clear-topics, não os dois.'],
        [rule !== undefined && options.clearRule === true, 'Escolha campos --rule-* ou --clear-rule, não os dois.'],
        [options.validUntil !== undefined && options.clearValidUntil === true, 'Escolha --valid-until ou --clear-valid-until, não os dois.']
    ];
    for (const [contradicts, message] of conflicts) {
        if (contradicts) {
            throw usageError(message);
        }
    }
}

function mergedRule(current: ClaimRule | null, changes: Readonly<Record<string, unknown>>): ClaimRule {
    const pick = (key: keyof ClaimRule): string | null =>
        changes[key] === undefined ? (current?.[key] ?? null) : (changes[key] as string);
    return {
        subject: pick('subject'),
        condition: pick('condition'),
        limit: pick('limit'),
        exception: pick('exception'),
        approver: pick('approver')
    };
}

/** The API replaces the whole `rule` object on PATCH, so a partial `--rule-*` edit merges over the current rule while keeping the caller's CAS version. */
async function resolveRulePatch(
    context: CliContext,
    claimId: string,
    options: BrainEditOptions,
    ruleChanges: Readonly<Record<string, unknown>> | undefined
): Promise<ClaimRule | null | undefined> {
    if (options.clearRule === true) {
        return null;
    }
    if (ruleChanges === undefined) {
        return undefined;
    }
    const detail: BrainClaimDetailView = (await call(context, options, {
        method: 'GET',
        path: claimPath(claimId)
    })) as BrainClaimDetailView;
    return mergedRule(detail.claim.rule, ruleChanges);
}

function editPatchOf(options: BrainEditOptions, text: string | undefined, rule: ClaimRule | null | undefined): Record<string, unknown> {
    const topics: readonly string[] | undefined =
        options.clearTopics === true ? [] : options.topic !== undefined && options.topic.length > 0 ? options.topic : undefined;
    return definedEntries([
        ['title', options.clearTitle === true ? null : options.title],
        ['text', text],
        ['topics', topics],
        ['rule', rule],
        ['pin', options.pin],
        ['validUntil', options.clearValidUntil === true ? null : options.validUntil],
        ['status', options.status]
    ]);
}

function editExternalNote(claim: BrainClaimView): string {
    if (claim.audience !== 'external' || claim.externalPublished) {
        return '';
    }
    if (claim.status === 'disabled') {
        return ' Ficou desligada e fora do atendimento externo; reative com `--status active` antes de publicar (`nexo brain publish`).';
    }
    return ' Saiu do atendimento externo até nova publicação (`nexo brain publish`).';
}

/** Edits a claim with required CAS `expectedVersion` (`PATCH /v1/brain/claims/:id`). */
export async function brainEdit(context: CliContext, claimId: string, options: BrainEditOptions): Promise<void> {
    const expectedVersion: number = expectedVersionOf(options.expectedVersion);
    const text: string | undefined = await readTextOption(context.stdin, options);
    const ruleChanges: Record<string, unknown> | undefined = ruleInputOf(options);
    assertNoClearConflicts(options, ruleChanges);
    const hasFields: boolean =
        Object.keys(editPatchOf(options, text, options.clearRule === true ? null : (ruleChanges as ClaimRule | undefined))).length > 0;
    if (!hasFields) {
        throw usageError(
            'Nenhuma mudança: informe --title, --text, --text-file, --topic, --rule-*, --pin, --valid-until, --status ou --clear-*.'
        );
    }
    const rule: ClaimRule | null | undefined = await resolveRulePatch(context, claimId, options, ruleChanges);
    const patch: Record<string, unknown> = editPatchOf(options, text, rule);
    const claim: BrainClaimView = (await call(context, options, {
        method: 'PATCH',
        path: claimPath(claimId),
        body: { expectedVersion, ...patch }
    })) as BrainClaimView;
    printSaved(context, options, claim, `Afirmação atualizada: versão ${String(claim.version)}.${editExternalNote(claim)}`);
}

/** Publishes or revokes a company claim for external customer-facing use (`POST /v1/brain/claims/:id/external`). */
export async function brainSetExternal(
    context: CliContext,
    claimId: string,
    publish: boolean,
    options: BrainExternalOptions
): Promise<void> {
    const expectedVersion: number = expectedVersionOf(options.expectedVersion);
    const claim: BrainClaimView = await setExternal(context, options, claimId, publish, expectedVersion);
    const done: string = publish
        ? `Afirmação publicada para clientes: versão ${String(claim.version)}.`
        : `Afirmação revogada para uso interno: versão ${String(claim.version)}.`;
    printSaved(context, options, claim, done);
}

/** Undoes a specific revision or an offline consolidation run on a claim (`POST /v1/brain/claims/:id/undo`). */
export async function brainUndo(context: CliContext, claimId: string, options: BrainUndoOptions): Promise<void> {
    const expectedVersion: number = expectedVersionOf(options.expectedVersion);
    const hasRevision: boolean = options.revision !== undefined && options.revision.trim() !== '';
    const hasRun: boolean = options.consolidationRun !== undefined && options.consolidationRun.trim() !== '';
    if (hasRevision === hasRun) {
        throw usageError(
            'Informe exatamente um: --revision <id> ou --consolidation-run <id>.',
            'Veja os ids no histórico com `nexo brain show <id>`.'
        );
    }
    const body: Readonly<Record<string, unknown>> = hasRevision
        ? { expectedVersion, revisionId: options.revision }
        : { expectedVersion, consolidationRunId: options.consolidationRun };
    const result: BrainClaimUndoView = (await call(context, options, {
        method: 'POST',
        path: claimPath(claimId, '/undo'),
        body
    })) as BrainClaimUndoView;
    if (options.json === true) {
        printJson(context, result);
        return;
    }
    const others: readonly string[] = result.restoredClaimIds.filter((id: string) => id !== result.claim.id);
    const restoredNote: string = others.length === 0 ? '' : ` Também restauradas: ${others.join(', ')}.`;
    printLine(context, `Desfeito: afirmação na versão ${String(result.claim.version)}.${restoredNote}`);
    printClaimSummary(context, result.claim);
}

/** Lists consolidation conflict notices in the actor's reach (`GET /v1/brain/notices`). */
export async function brainNotices(context: CliContext, options: GlobalOptions): Promise<void> {
    const notices: BrainNoticesView = (await call(context, options, { method: 'GET', path: '/v1/brain/notices' })) as BrainNoticesView;
    if (options.json === true) {
        printJson(context, notices);
        return;
    }
    if (notices.items.length === 0) {
        printLine(context, 'Nenhum aviso de conflito.');
        return;
    }
    for (const notice of notices.items) {
        const when: string = notice.occurredAt ?? notice.updatedAt;
        printLine(context, `${notice.id}  afirmação ${notice.claimId} (v${String(notice.claimVersion)})  ${when}`);
        printLine(context, `  conflito: ${notice.summary}`);
        printClaimSummary(context, notice.claim);
    }
}
