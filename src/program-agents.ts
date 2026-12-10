import { Option } from 'commander';
import type { Command } from 'commander';
import { guidesCreate, guidesEdit, guidesList, guidesShow, guidesSwitch } from './commands/agent-guides.js';
import type { GuideOptions } from './commands/agent-guides.js';
import { agentsHours, agentsList, agentsSet, agentsShow } from './commands/agents.js';
import type { AgentsOptions } from './commands/agents.js';
import type { CliContext } from './context.js';
import { usageError } from './errors.js';

function collect(value: string, previous: readonly string[] | undefined): readonly string[] {
    return [...(previous ?? []), value];
}

function addShowAndSet(agents: Command, context: CliContext): void {
    agents
        .command('show')
        .description('Mostra a configuração de um agente')
        .argument('<agente>', 'sdr ou cs')
        .action(async (role: string, _options: AgentsOptions, command: Command) => {
            await agentsShow(context, role, command.optsWithGlobals());
        });
    agents
        .command('set')
        .description('Muda um agente: mostra o que muda e só salva depois do sim (só administrador)')
        .argument('<agente>', 'sdr ou cs')
        .option('--on', 'liga o agente')
        .option('--off', 'desliga o agente')
        .option('--cases <casos>', 'after_hours, stalled_queue e covered_by_knowledge, separados por vírgula; none para nenhum')
        .option('--book-meeting', 'o Agente SDR marca reunião na agenda do vendedor')
        .option('--no-book-meeting', 'o Agente SDR deixa de marcar reunião')
        .option('--meeting-minutes <min>', 'duração da reunião: 30, 45 ou 60')
        .option('--meeting-lead <min>', 'antecedência mínima da reunião: 120, 240 ou 1440')
        .option('--name <nome>', 'nome do agente nas conversas (até 30 caracteres)')
        .option('-y, --yes', 'salva logo depois de mostrar o que muda')
        .action(async (role: string, _options: AgentsOptions, command: Command) => {
            refuseBothBookFlags(command);
            await agentsSet(context, role, command.optsWithGlobals());
        });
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

const ROLE_HELP: string = 'sdr ou cs';

function addGuideReads(guides: Command, context: CliContext): void {
    guides
        .command('list')
        .description('Lista os guias de um agente, com o estado e quando o agente abre cada um')
        .argument('<agente>', ROLE_HELP)
        .addOption(new Option('--status <estado>', 'só os ligados (active) ou só os desligados (disabled)').choices(['active', 'disabled']))
        .action(async (role: string, _options: GuideOptions, command: Command) => {
            await guidesList(context, role, command.optsWithGlobals());
        });
    guides
        .command('show')
        .description('Abre um guia: nome, quando usar, estado, versão e o texto que o agente lê')
        .argument('<agente>', ROLE_HELP)
        .argument('<guia>', 'id do guia')
        .action(async (role: string, guideId: string, _options: GuideOptions, command: Command) => {
            await guidesShow(context, role, guideId, command.optsWithGlobals());
        });
}

function withGuideContent(command: Command): Command {
    return command
        .option('--name <nome>', 'o nome do guia, em uma linha')
        .option('--description <texto>', 'quando o agente abre o guia, em uma linha')
        .option('--text <texto>', 'o texto que o agente lê')
        .option('--text-file <arquivo>', 'o texto de um arquivo, ou - para o stdin');
}

function addGuideWrites(guides: Command, context: CliContext): void {
    withGuideContent(
        guides
            .command('create')
            .description('Cria um guia, já ligado: vale no próximo turno do agente (perfil que edita os agentes)')
            .argument('<agente>', ROLE_HELP)
    ).action(async (role: string, _options: GuideOptions, command: Command) => {
        await guidesCreate(context, role, command.optsWithGlobals());
    });
    withGuideContent(
        guides
            .command('edit')
            .description('Edita o nome, o quando usar ou o texto de um guia; o que não vier fica como está')
            .argument('<agente>', ROLE_HELP)
            .argument('<guia>', 'id do guia')
            .option('--expected-version <n>', 'a versão que você leu (`show`); a API recusa se o guia mudou desde então')
    ).action(async (role: string, guideId: string, _options: GuideOptions, command: Command) => {
        await guidesEdit(context, role, guideId, command.optsWithGlobals());
    });
    for (const on of [true, false]) {
        guides
            .command(on ? 'on' : 'off')
            .description(on ? 'Liga um guia: o agente volta a abri-lo' : 'Desliga um guia: o agente deixa de abri-lo, sem apagar')
            .argument('<agente>', ROLE_HELP)
            .argument('<guia>', 'id do guia')
            .action(async (role: string, guideId: string, _options: GuideOptions, command: Command) => {
                await guidesSwitch(context, role, guideId, on, command.optsWithGlobals());
            });
    }
}

function addGuides(agents: Command, context: CliContext): void {
    const guides: Command = agents
        .command('guides')
        .alias('guias')
        .description('Os guias do Agente SDR e do Agente CS: lista, abre, cria, edita, liga e desliga');
    addGuideReads(guides, context);
    addGuideWrites(guides, context);
}

/** Commander keeps only the last of --book-meeting and --no-book-meeting, so the contradiction is read from the arguments. */
function refuseBothBookFlags(command: Command): void {
    let root: Command = command;
    while (root.parent !== null) {
        root = root.parent;
    }
    const args: readonly string[] = (root as Command & { readonly rawArgs: readonly string[] }).rawArgs;
    if (args.includes('--book-meeting') && args.includes('--no-book-meeting')) {
        throw usageError('Escolha --book-meeting ou --no-book-meeting, não os dois.');
    }
}

export function addAgentCommands(program: Command, context: CliContext): void {
    const agents: Command = program
        .command('agents')
        .alias('agentes')
        .description('Os Agentes de atendimento (SDR e CS): o estado, a configuração, os guias e o horário de reunião')
        .action(async (_options: AgentsOptions, command: Command) => {
            await agentsList(context, command.optsWithGlobals());
        });
    addShowAndSet(agents, context);
    addHours(agents, context);
    addGuides(agents, context);
}
