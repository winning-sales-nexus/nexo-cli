import { Option } from 'commander';
import type { Command } from 'commander';
import { brainCreate, brainEdit, brainIndex, brainList, brainNotices, brainSetExternal, brainShow, brainUndo } from './commands/brain.js';
import type { BrainCreateOptions, BrainEditOptions, BrainExternalOptions, BrainListOptions, BrainUndoOptions } from './commands/brain.js';
import { brainImport } from './commands/brain-import.js';
import type { ImportOptions } from './commands/brain-import.js';
import type { CliContext, GlobalOptions } from './context.js';

function collect(value: string, previous: readonly string[]): readonly string[] {
    return [...previous, value];
}

const KINDS: readonly string[] = ['norm', 'fact', 'manner'];
const LEVELS: readonly string[] = ['company', 'area', 'team', 'person'];
const ORIGINS: readonly string[] = ['human', 'source', 'inferred_team', 'inferred_customer'];
const AUDIENCES: readonly string[] = ['internal', 'external'];
const FILTER_STATUSES: readonly string[] = ['active', 'disabled', 'superseded', 'expired'];
const TOGGLE_STATUSES: readonly string[] = ['active', 'disabled'];
const SUBJECT_TYPES: readonly string[] = ['company', 'account', 'contact', 'user'];
const PINS: readonly string[] = ['auto', 'always', 'never'];
const EXPECTED_VERSION_HELP: string = 'versão atual conhecida da afirmação (obrigatória; veja `nexo brain show <id>`)';

function withRuleOptions(command: Command): Command {
    return command
        .option('--rule-subject <assunto>', 'norma: assunto da regra (até 64 caracteres)')
        .option('--rule-condition <texto>', 'norma: condição em que se aplica (até 500 caracteres)')
        .option('--rule-limit <texto>', 'norma: limite que o Nexo não pode ultrapassar (até 300 caracteres)')
        .option('--rule-exception <texto>', 'norma: exceção permitida (até 500 caracteres)')
        .option('--rule-approver <texto>', 'norma: quem aprova a exceção (até 160 caracteres)');
}

function addListCommand(brain: Command, context: CliContext): void {
    brain
        .command('list')
        .description('Lista ou busca afirmações do Cérebro no seu alcance (busca híbrida sem acento + significado quando há termos)')
        .argument('[busca...]', 'termos para busca híbrida por palavras e significado')
        .addOption(new Option('--kind <tipo>', 'tipo da afirmação: norm (norma), fact (fato) ou manner (preferência)').choices(KINDS))
        .addOption(new Option('--level <nível>', 'camada: company, area, team ou person').choices(LEVELS))
        .option('--scope <id>', 'id da área, do time ou da pessoa (veja `nexo brain index`)')
        .addOption(new Option('--origin <origem>', 'origem da afirmação').choices(ORIGINS))
        .addOption(new Option('--audience <público>', 'público: internal ou external').choices(AUDIENCES))
        .addOption(new Option('--status <situação>', 'situação: active (padrão), disabled, superseded ou expired').choices(FILTER_STATUSES))
        .addOption(new Option('--subject-type <sujeito>', 'sobre quem é a afirmação').choices(SUBJECT_TYPES))
        .option('--subject-id <id>', 'id da conta, do contato ou do usuário')
        .option('--limit <n>', 'limite de afirmações devolvidas (até 200)')
        .action(async (terms: readonly string[], _options: BrainListOptions, command: Command) => {
            await brainList(context, terms.length === 0 ? undefined : terms.join(' '), command.optsWithGlobals());
        });
}

function addReadCommands(brain: Command, context: CliContext): void {
    brain
        .command('index')
        .description('Índice do Cérebro no seu alcance: contagens por camada, áreas, times, avisos e resumo das afirmações ativas')
        .action(async (_options: GlobalOptions, command: Command) => {
            await brainIndex(context, command.optsWithGlobals());
        });
    addListCommand(brain, context);
    brain
        .command('show')
        .description('Abre uma afirmação completa com fontes e histórico de revisões')
        .argument('<afirmação>', 'id da afirmação')
        .action(async (claimId: string, _options: GlobalOptions, command: Command) => {
            await brainShow(context, claimId, command.optsWithGlobals());
        });
    brain
        .command('notices')
        .description('Lista os avisos de conflito gravados pela consolidação no seu alcance')
        .action(async (_options: GlobalOptions, command: Command) => {
            await brainNotices(context, command.optsWithGlobals());
        });
}

function addCreateCommand(brain: Command, context: CliContext): void {
    withRuleOptions(
        brain
            .command('create')
            .description('Cria uma afirmação com vigência imediata (nasce interna por padrão; use --external só como admin na empresa)')
            .addOption(new Option('--kind <tipo>', 'tipo: norm (norma), fact (fato) ou manner (preferência)').choices(KINDS))
            .addOption(new Option('--level <nível>', 'camada: company, area, team ou person').choices(LEVELS))
            .option('--scope <id>', 'id da área ou do time (obrigatório em area e team; veja `nexo brain index`)')
            .addOption(new Option('--subject-type <sujeito>', 'sobre quem é a afirmação').choices(SUBJECT_TYPES))
            .option('--subject-id <id>', 'id da conta, do contato ou do usuário (obrigatório em account e contact)')
            .option('--task-scope <recorte>', 'recorte opcional de tarefa (até 64 caracteres)')
            .option('--external', 'nasce publicada para clientes (só administrador na camada company)')
            .option('--title <título>', 'título curto opcional')
            .option('--text <texto>', 'texto completo da afirmação')
            .option('--text-file <arquivo>', 'texto da afirmação de um arquivo, ou - para o stdin')
            .option('--topic <tópico>', 'tópico para agrupar (repita para mais de um)', collect, [])
            .addOption(new Option('--pin <fixação>', 'fixação: auto (padrão), always ou never').choices(PINS))
            .option('--valid-until <iso>', 'validade opcional em ISO 8601')
    ).action(async (_options: BrainCreateOptions, command: Command) => {
        await brainCreate(context, command.optsWithGlobals());
    });
}

function addEditCommand(brain: Command, context: CliContext): void {
    withRuleOptions(
        brain
            .command('edit')
            .description('Edita uma afirmação (ou alterna entre ativa e desligada) com controle de versão (CAS)')
            .argument('<afirmação>', 'id da afirmação')
            .option('--expected-version <n>', EXPECTED_VERSION_HELP)
            .option('--title <título>', 'novo título curto')
            .option('--clear-title', 'limpa o título')
            .option('--text <texto>', 'novo texto completo')
            .option('--text-file <arquivo>', 'novo texto de um arquivo, ou - para o stdin')
            .option('--topic <tópico>', 'nova lista de tópicos (repita para mais de um)', collect, [])
            .option('--clear-topics', 'limpa os tópicos')
            .option('--clear-rule', 'limpa os campos estruturados da norma')
            .addOption(new Option('--pin <fixação>', 'nova fixação: auto, always ou never').choices(PINS))
            .option('--valid-until <iso>', 'nova validade em ISO 8601')
            .option('--clear-valid-until', 'limpa a validade')
            .addOption(new Option('--status <situação>', 'nova situação: active (ativa) ou disabled (desligada)').choices(TOGGLE_STATUSES))
    ).action(async (claimId: string, _options: BrainEditOptions, command: Command) => {
        await brainEdit(context, claimId, command.optsWithGlobals());
    });
}

function addExternalAndUndoCommands(brain: Command, context: CliContext): void {
    for (const publish of [true, false]) {
        brain
            .command(publish ? 'publish' : 'unpublish')
            .description(
                publish
                    ? 'Publica uma afirmação ativa da empresa para clientes no atendimento externo (só administrador)'
                    : 'Revoga uma afirmação da empresa para uso apenas interno (só administrador)'
            )
            .argument('<afirmação>', 'id da afirmação')
            .option('--expected-version <n>', EXPECTED_VERSION_HELP)
            .action(async (claimId: string, _options: BrainExternalOptions, command: Command) => {
                await brainSetExternal(context, claimId, publish, command.optsWithGlobals());
            });
    }
    brain
        .command('undo')
        .description('Desfaz uma revisão (--revision) ou o que uma rodada da consolidação fez (--consolidation-run) com CAS')
        .argument('<afirmação>', 'id da afirmação')
        .option('--expected-version <n>', EXPECTED_VERSION_HELP)
        .option('--revision <id>', 'id da revisão específica a restaurar ou desfazer')
        .option('--consolidation-run <id>', 'id da rodada da consolidação a desfazer nesta afirmação (e na fusão dela)')
        .action(async (claimId: string, _options: BrainUndoOptions, command: Command) => {
            await brainUndo(context, claimId, command.optsWithGlobals());
        });
}

function addImportCommand(brain: Command, context: CliContext): void {
    brain
        .command('import')
        .description(
            'Sobe documentos (como materiais da Base) e skills (SKILL.md, skill.markdown, skill.txt, já ativas em /v1/brain/skills) de uma pasta para o Cérebro'
        )
        .argument('<pasta>', 'a pasta com os documentos (PDF, DOCX, PPTX, XLSX, MD, TXT) e/ou skills (SKILL.md, skill.markdown, skill.txt)')
        .option('--scope <nível>', 'onde o import vale: company (empresa) ou area')
        .option('--area <id>', 'a área (veja `nexo brain index`); vale com o nível area')
        .option(
            '--external',
            'o material também é para clientes, só no nível da empresa (o agente de atendimento lê); sem ele, fica interno'
        )
        .option('--topic <tópico>', 'um tópico que organiza o que o Nexo aprende do material (repita para mais de um)', collect, [])
        .option('-y, --yes', 'manda sem perguntar (só depois do sim da pessoa)')
        .action(async (folder: string, _options: ImportOptions, command: Command) => {
            await brainImport(context, folder, command.optsWithGlobals());
        });
}

export function addBrainCommands(program: Command, context: CliContext): void {
    const brain: Command = program
        .command('brain')
        .alias('cerebro')
        .description(
            'O Cérebro: índice, busca, leitura, criação, edição, publicação externa, desfazer, avisos de conflito e importação de materiais'
        );
    addReadCommands(brain, context);
    addCreateCommand(brain, context);
    addEditCommand(brain, context);
    addExternalAndUndoCommands(brain, context);
    addImportCommand(brain, context);
}
