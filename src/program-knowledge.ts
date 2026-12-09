import type { Command } from 'commander';
import { itemsCreate, itemsEdit, itemsList, itemsRemove, itemsSwitch, itemsUndoReplacement } from './commands/knowledge.js';
import type { KnowledgeOptions } from './commands/knowledge.js';
import type { CliContext } from './context.js';

const TYPE_HELP: string = 'rule, practice, product_fact, price, proof ou standard';

function addItemReads(items: Command, context: CliContext): void {
    items
        .command('list')
        .description('Lista os itens, com o tema de cada um')
        .option('--type <tipo>', `só os itens deste tipo (${TYPE_HELP})`)
        .option(
            '--theme <id>',
            'só os itens deste tema; veja os ids na saída de `nexo knowledge items list --json` (a CLI percorre as páginas e filtra)'
        )
        .option('--page <n>', 'a página')
        .option('--page-size <n>', 'itens por página (até 100)')
        .action(async (_options: KnowledgeOptions, command: Command) => {
            await itemsList(context, command.optsWithGlobals());
        });
}

function withRuleOptions(command: Command): Command {
    return command
        .option(
            '--subject <assunto>',
            'campos da regra (type rule): discount, minimum_price, deadline, payment_terms, integration, scope ou implementation'
        )
        .option('--condition <texto>', 'regra: a condição que ativa')
        .option('--limit <texto>', 'regra: o valor do limite')
        .option('--exception <texto>', 'regra: a exceção conhecida')
        .option('--approver <texto>', 'regra: quem aprova a exceção');
}

function addItemCreateEdit(items: Command, context: CliContext): void {
    withRuleOptions(
        items
            .command('create')
            .description('Escreve um item à mão; entra em uso na hora')
            .option('--type <tipo>', TYPE_HELP)
            .option('--text <texto>', 'o texto curto do item')
            .option('--theme <id>', 'o tema do item (veja os ids na saída de `nexo knowledge items list --json`; sem ele, o tema padrão)')
            .option('--confirmation-token <token>', 'troca o que o item contradiz, com o token que o Cérebro devolveu (dá para desfazer)')
    ).action(async (_options: KnowledgeOptions, command: Command) => {
        await itemsCreate(context, command.optsWithGlobals());
    });
    withRuleOptions(
        items
            .command('edit')
            .description('Edita um item: texto, tipo, tema ou campos da regra')
            .argument('<item>', 'id do item')
            .option('--text <texto>', 'o texto novo')
            .option('--type <tipo>', `o tipo novo (${TYPE_HELP})`)
            .option('--theme <id>', 'o tema novo (veja os ids na saída de `nexo knowledge items list --json`)')
            .option('--confirmation-token <token>', 'troca o que o item contradiz, com o token que o Cérebro devolveu (dá para desfazer)')
    ).action(async (itemId: string, _options: KnowledgeOptions, command: Command) => {
        await itemsEdit(context, itemId, command.optsWithGlobals());
    });
}

function addItemStates(items: Command, context: CliContext): void {
    for (const on of [true, false]) {
        items
            .command(on ? 'on' : 'off')
            .description(on ? 'Liga um item desligado: volta a ficar em uso' : 'Desliga um item: sai de uso, sem apagar')
            .argument('<item>', 'id do item')
            .action(async (itemId: string, _options: KnowledgeOptions, command: Command) => {
                await itemsSwitch(context, itemId, on, command.optsWithGlobals());
            });
    }
    items
        .command('undo-replacement')
        .description('Desfaz uma troca: o item que saiu de uso volta e o que o trocou sai (só se ninguém mexeu nele depois)')
        .argument('<item>', 'id do item que saiu de uso na troca')
        .action(async (itemId: string, _options: KnowledgeOptions, command: Command) => {
            await itemsUndoReplacement(context, itemId, command.optsWithGlobals());
        });
    items
        .command('remove')
        .description('Remove um item de vez; para tirar de uso por um tempo, use off')
        .argument('<item>', 'id do item')
        .option('-y, --yes', 'remove sem perguntar (só depois do sim da pessoa)')
        .action(async (itemId: string, _options: KnowledgeOptions, command: Command) => {
            await itemsRemove(context, itemId, command.optsWithGlobals());
        });
}

function addItemCommands(knowledge: Command, context: CliContext): void {
    const items: Command = knowledge.command('items').description('Os itens da Base: lista, cria, edita, liga, desliga e remove');
    addItemReads(items, context);
    addItemCreateEdit(items, context);
    addItemStates(items, context);
}

export function addKnowledgeCommands(program: Command, context: CliContext): void {
    const knowledge: Command = program
        .command('knowledge')
        .alias('base')
        .description('A Base de conhecimento: itens. Só admin, com o escopo calibration:write para escrever');
    addItemCommands(knowledge, context);
}
