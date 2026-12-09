import { clientOf, printJson, printLine, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { usageError } from '../errors.js';
import type { ApiResponse } from '../http/nexo-client.js';

export const PIPELINE_ROLES: readonly string[] = ['pre_sales', 'sales', 'post_sales', 'out'];
const OBJECT_TYPES: readonly string[] = ['deal', 'lead'];

export interface CrmPipelinesOptions extends GlobalOptions {
    readonly type?: string;
}

interface PipelineRoleView {
    readonly id: string;
    readonly objectType: 'deal' | 'lead';
    readonly name: string;
    readonly role: string;
    readonly suggestedRole: string;
    readonly isAnalyzed: boolean;
    readonly chosenByAdmin: boolean;
    readonly openDeals: number | null;
}

const ROLE_LABELS: ReadonlyMap<string, string> = new Map([
    ['pre_sales', 'pré-vendas'],
    ['sales', 'vendas'],
    ['post_sales', 'pós-venda'],
    ['out', 'fora']
]);

function roleLabelOf(role: string): string {
    return ROLE_LABELS.get(role) ?? role;
}

function describe(pipeline: PipelineRoleView): string {
    const source: string = pipeline.chosenByAdmin
        ? 'escolhido por um admin'
        : `sugestão do Nexo${pipeline.suggestedRole === pipeline.role ? '' : `: ${roleLabelOf(pipeline.suggestedRole)}`}`;
    const open: string = pipeline.openDeals === null ? '' : `, ${String(pipeline.openDeals)} abertos`;
    const analyzed: string = pipeline.isAnalyzed ? 'entra na análise' : 'fora da análise';
    return `${pipeline.id}  ${pipeline.objectType.padEnd(4)}  ${roleLabelOf(pipeline.role).padEnd(10)}  ${pipeline.name}  (${source}; ${analyzed}${open})`;
}

export async function pipelinesList(context: CliContext, options: CrmPipelinesOptions): Promise<void> {
    if (options.type !== undefined && !OBJECT_TYPES.includes(options.type)) {
        throw usageError(`Tipo inválido: ${options.type}.`, 'Use deal ou lead.');
    }
    const response: ApiResponse = await clientOf(context, sessionOf(context, options)).request({
        method: 'GET',
        path: '/v1/crm/pipelines',
        ...(options.type === undefined ? {} : { query: { objectType: options.type } })
    });
    const pipelines: readonly PipelineRoleView[] = response.body as readonly PipelineRoleView[];
    if (options.json === true) {
        printJson(context, pipelines);
        return;
    }
    if (pipelines.length === 0) {
        printLine(context, 'Nenhum funil.');
        return;
    }
    pipelines.forEach((pipeline) => {
        printLine(context, describe(pipeline));
    });
}

export async function pipelinesRole(context: CliContext, pipelineId: string, role: string, options: GlobalOptions): Promise<void> {
    if (!PIPELINE_ROLES.includes(role)) {
        throw usageError(`Papel inválido: ${role}.`, 'Use pre_sales, sales, post_sales ou out.');
    }
    const response: ApiResponse = await clientOf(context, sessionOf(context, options)).request({
        method: 'PUT',
        path: `/v1/crm/pipelines/${encodeURIComponent(pipelineId)}/role`,
        body: { role }
    });
    const pipeline: PipelineRoleView = response.body as PipelineRoleView;
    if (options.json === true) {
        printJson(context, pipeline);
        return;
    }
    printLine(
        context,
        `Funil ${pipeline.name}: papel ${roleLabelOf(pipeline.role)}${pipeline.isAnalyzed ? ' (entra na análise)' : ' (fora da análise)'}.`
    );
}
