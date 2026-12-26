import type { Command } from 'commander';
import { agentsHours } from './commands/agents.js';
import type { AgentsOptions } from './commands/agents.js';
import type { CliContext } from './context.js';

function collect(value: string, previous: readonly string[] | undefined): readonly string[] {
    return [...(previous ?? []), value];
}

function addHours(agents: Command, context: CliContext): void {
    agents
        .command('hours')
        .description(
            'O horário de reunião: sem vendedor, lê e muda o seu; com o id de um vendedor, só lê (cada um muda o próprio). Mudar mostra o que muda e pede o sim'
        )
        .argument('[vendedor]', 'id do vendedor, só para ler')
        .option(
            '--day <dias=faixas>',
            'o horário próprio inteiro, como seg-sex=09:00-12:00,14:00-18:00 (repita por dia ou grupo de dias)',
            collect
        )
        .option('--company', 'apaga o horário próprio e volta ao da empresa')
        .option('-y, --yes', 'salva logo depois de mostrar o que muda')
        .action(async (seller: string | undefined, _options: AgentsOptions, command: Command) => {
            await agentsHours(context, seller, command.optsWithGlobals());
        });
}

export function addAgentCommands(program: Command, context: CliContext): void {
    const agents: Command = program
        .command('agents')
        .alias('agentes')
        .description('O horário de reunião que o agente de atendimento usa para marcar com o cliente');
    addHours(agents, context);
}
