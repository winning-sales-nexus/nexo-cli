import type { Command } from 'commander';
import { pipelinesList, pipelinesRole } from './commands/crm.js';
import type { CrmPipelinesOptions } from './commands/crm.js';
import type { CliContext, GlobalOptions } from './context.js';

export function addCrmCommands(program: Command, context: CliContext): void {
    const pipelines: Command = program
        .command('crm')
        .description('A estrutura do CRM da empresa')
        .command('pipelines')
        .description('Os funis e o papel de cada um (pré-vendas, vendas, pós-venda ou fora)');
    pipelines
        .command('list')
        .description('Lista os funis de qualquer CRM, com o papel, a sugestão do Nexo e se entram na análise (escopo context:read)')
        .option('--type <tipo>', 'só os funis deste tipo: deal ou lead')
        .action(async (_options: CrmPipelinesOptions, command: Command) => {
            await pipelinesList(context, command.optsWithGlobals());
        });
    pipelines
        .command('role')
        .description('Escolhe o papel de um funil; só o de vendas entra na análise (só admin, escopo crm:schema)')
        .argument('<id>', 'id do funil (nexo crm pipelines list)')
        .argument('<papel>', 'pre_sales, sales, post_sales ou out')
        .action(async (pipelineId: string, role: string, _options: GlobalOptions, command: Command) => {
            await pipelinesRole(context, pipelineId, role, command.optsWithGlobals());
        });
}
