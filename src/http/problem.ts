import { CliError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { ExitCode } from '../exit-codes.types.js';

export interface Problem {
    readonly type: string;
    readonly title: string;
    readonly status: number;
    readonly detail: string | null;
    readonly requestId: string | null;
    readonly meta?: Readonly<Record<string, unknown>>;
}

function textOf(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null;
}

export function problemOf(status: number, body: unknown): Problem {
    const fields: Record<string, unknown> = typeof body === 'object' && body !== null ? { ...body } : {};
    return {
        type: textOf(fields.type) ?? 'about:blank',
        title: textOf(fields.title) ?? `A API respondeu ${String(status)}`,
        status,
        detail: textOf(fields.detail),
        requestId: textOf(fields.requestId),
        ...(isRecord(fields.meta) ? { meta: fields.meta } : {})
    };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sentenceOf(item: unknown): string | null {
    if (!isRecord(item)) {
        return textOf(item);
    }
    const label: string | null = textOf(item.label);
    const reason: string | null = textOf(item.reason);
    const field: string | null = textOf(item.path) ?? textOf(item.field);
    const message: string | null = textOf(item.message);
    if (field !== null && message !== null) {
        return `${field}: ${message}`;
    }
    return textOf(item.sentence) ?? (label === null || reason === null ? null : `${label}: ${reason}`);
}

function listedIn(meta: Readonly<Record<string, unknown>> | undefined): string | null {
    const items: readonly unknown[] = [meta?.issues, meta?.pending, meta?.problems, meta?.findings].flatMap((list: unknown) =>
        Array.isArray(list) ? (list as readonly unknown[]) : []
    );
    const lines: readonly string[] = items.map(sentenceOf).flatMap((line: string | null) => (line === null ? [] : [`  - ${line}`]));
    return lines.length === 0 ? null : lines.join('\n');
}

const EXIT_BY_STATUS: Readonly<Record<number, ExitCode>> = {
    401: EXIT_CODES.unauthenticated,
    403: EXIT_CODES.forbidden,
    404: EXIT_CODES.notFound,
    429: EXIT_CODES.rateLimited
};

const HINT_BY_STATUS: Readonly<Record<number, string>> = {
    401: 'Rode `nexo login` de novo, ou confira NEXO_TOKEN.',
    403: 'O token não tem o escopo, ou o seu perfil no Nexo não libera esta operação.',
    429: 'Espere um pouco: o limite é da empresa, somando todos os tokens.'
};

const HINT_BY_TYPE: Readonly<Record<string, string | null>> = {
    'public_api.platform_company_required': 'Escolha uma empresa: `nexo companies` lista, `nexo use <empresa>` escolhe.',
    'public_api.platform_company_expired': 'A escolha vale 1 hora: escolha de novo com `nexo use <empresa> --reason "<motivo>"`.',
    'public_api.platform_connection_only': 'Só a conexão de plataforma (login do admin da empresa do Nexo) escolhe empresa.',
    'plans.module_requires_missing': 'Libere antes o módulo exigido, ou rode de novo com --with-required para liberar os dois juntos.',
    'plans.module_has_dependents': 'Tire antes o módulo que depende deste, que vem na mensagem.',
    'platform_admin.platform_company_capabilities_fixed': 'Escolha a empresa de um cliente: `nexo companies` lista.',
    'agents.writing_budget': null,
    'core.too_many_attempts': 'Espere alguns minutos: o limite é por pessoa e por empresa, somado ao do app.',
    'copilot.confirmation_stale': 'O modelo mudou depois da prévia: rode o comando de novo e confirme.',
    'connect.erp_operation_not_found': 'Veja as operações que você alcança com `nexo erp list`.',
    'connect.operation_failed': 'O erro veio do outro sistema (o ERP), não do Nexo. Quem cuida do conector lê a execução citada e corrige.',
    'connect.operation_timeout': 'O outro sistema (o ERP) não respondeu a tempo; o Nexo está de pé. Tente de novo mais tarde.',
    'connect.hosts_awaiting_approval': 'Rode `nexo connect hosts approve`, confira os hosts e confirme o pedido na CLI.',
    'connect.change_request_closed': 'Consulte o pedido antes de solicitar uma nova prévia.',
    'connect.confirmation_stale': 'Mudou algo depois do pedido: rode o comando de novo e confira o que muda.',
    'connect.pause_before_delete': 'Só se apaga um conector pausado ou em rascunho: pause antes com `nexo connect pause`.',
    'connect.app_on_air': 'Tire o app do ar antes com `nexo apps unpublish <app>` e peça para apagar de novo.',
    'connect.run_in_progress': 'Há uma execução em andamento: espere terminar (veja `nexo connect runs`) e tente de novo.',
    'agents.template_required': 'Diga o modelo da versão nova com --template <id>.',
    'skills.not_found': 'Veja as skills no seu alcance com `nexo skills list`.',
    'flows.entity_not_found': 'Liste as entidades visíveis com `nexo automations entities` ou `nexo explain automations`.',
    'flows.draft_stale': 'O rascunho da automação mudou: baixe a versão atual com `nexo automations pull` antes de publicar.',
    'dashboards.spec_invalid': 'Confira o catálogo vivo com `nexo dashboards catalog` e as regras com `nexo docs search paineis`.',
    'dashboards.proposal_conflict': 'Outro usuário alterou o painel: faça `nexo dashboards pull` numa pasta nova e refaça.',
    'identity.access_not_granted':
        'Seu perfil no Nexo não inclui esta permissão. Confira com `nexo whoami` e `nexo docs search conta-e-acesso`.',
    'identity.access_denied_by_profile':
        'Seu perfil não alcança esta ação ou módulo. Confira `nexo whoami` e `nexo docs search conta-e-acesso`.'
};

function planHint(problem: Problem): string {
    const product: unknown = problem.meta?.product;
    const what: string = typeof product === 'string' && product !== '' ? product : 'este produto';
    return `A empresa não tem ${what} no plano: peça a quem administra o Nexo para contratar.`;
}

function hintOf(problem: Problem): string | null {
    if (problem.type === 'plans.product_not_contracted') {
        return planHint(problem);
    }
    const typed: string | null | undefined = HINT_BY_TYPE[problem.type];
    const listed: string | null = listedIn(problem.meta);
    if (typed === undefined) {
        return HINT_BY_STATUS[problem.status] ?? listed;
    }
    if (typed === null) {
        return null;
    }
    return listed === null ? typed : `${listed}\n${typed}`;
}

export class NexoApiError extends CliError {
    public readonly problem: Problem;

    public constructor(problem: Problem, hint: string | null = null) {
        super(NexoApiError.messageOf(problem), EXIT_BY_STATUS[problem.status] ?? EXIT_CODES.failure, hint ?? hintOf(problem));
        this.name = 'NexoApiError';
        this.problem = problem;
    }

    private static messageOf(problem: Problem): string {
        const reference: string = problem.requestId === null ? '' : ` (pedido ${problem.requestId})`;
        const detail: string = problem.detail === null ? '' : `: ${problem.detail}`;
        return `${problem.title}${detail}${reference}`;
    }
}

/** The scope a 403 says is missing (public_api.insufficient_scope carries it in meta.scope). */
export function missingScopeOf(problem: Problem): string | null {
    return problem.status === 403 ? textOf(problem.meta?.scope) : null;
}

/** The exact login command that asks for the scope the token lacks, keeping the scopes it already has. */
export function loginHintFor(missing: string, granted: readonly string[]): string {
    const scopes: string = [...new Set([...granted, missing])].join(' ');
    return `Falta o escopo ${missing}, que só vem quando pedido pelo nome. Rode: nexo login --scopes "${scopes}"`;
}
