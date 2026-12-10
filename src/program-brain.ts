import type { Command } from 'commander';
import { brainAreas, brainCreate, brainEdit, brainList, brainRemove } from './commands/brain.js';
import type { BrainOptions } from './commands/brain.js';
import { brainImport } from './commands/brain-import.js';
import type { ImportOptions } from './commands/brain-import.js';
import type { CliContext } from './context.js';

function collect(value: string, previous: readonly string[]): readonly string[] {
    return [...previous, value];
}

const LEVEL: string = '<nível>';
const LEVEL_HELP: string = 'company (empresa), area, team (time) ou person (pessoal)';

function addReadCommands(brain: Command, context: CliContext): void {
    brain
        .command('areas')
        .description('As áreas da empresa (o id vai em --area)')
        .action(async (_options: BrainOptions, command: Command) => {
            await brainAreas(context, command.optsWithGlobals());
        });
    brain
        .command('list')
        .description('Lista as skills de um nível (a pessoal é só sua)')
        .argument(LEVEL, LEVEL_HELP)
        .option('--scope <id>', 'só de uma área ou de um time')
        .action(async (level: string, _options: BrainOptions, command: Command) => {
            await brainList(context, level, command.optsWithGlobals());
        });
}

function addWriteCommands(brain: Command, context: CliContext): void {
    brain
        .command('create')
        .description(
            'Cria uma skill por texto livre (--body) ou pela ideia; o Cérebro escreve o que faltar e a skill nasce em teste. Só admin, com calibration:write'
        )
        .argument(LEVEL, LEVEL_HELP)
        .option('--area <id>', 'a área da skill (nível area)')
        .option('--team <id>', 'o time da skill (nível team)')
        .option('--name <nome>', 'o nome da skill (opcional; o Cérebro escolhe se ficar de fora)')
        .option('--description <texto>', 'quando usar a skill, em uma linha (opcional; o Cérebro escreve se ficar de fora)')
        .option('--body <texto>', 'o texto da skill, livre; com ele, objetivo, momento e exemplo são opcionais')
        .option('--objective <texto>', 'o objetivo, em uma linha')
        .option('--moment <momento>', 'a situação em que a skill atua (veja os valores na saída de `nexo brain list <nível> --json`)')
        .option('--always <texto>', 'o que fazer sempre (repita para mais de um)', collect, [])
        .option('--never <texto>', 'o que nunca fazer (repita para mais de um)', collect, [])
        .option('--example <texto>', 'um exemplo de como deve sair, em uma linha')
        .option('--confirm-replace', 'troca a skill que a nova contradiz, se o Cérebro oferecer (dá para desfazer)')
        .action(async (level: string, _options: BrainOptions, command: Command) => {
            await brainCreate(context, level, command.optsWithGlobals());
        });
}

function addImportCommand(brain: Command, context: CliContext): void {
    brain
        .command('import')
        .description(
            'Sobe os documentos de uma pasta de projeto do Claude para a Base: cada um vira um material interno, que o Nexo lê em seguida. Só admin'
        )
        .argument('<pasta>', 'a pasta com os documentos (PDF, DOCX, PPTX, XLSX, MD, TXT)')
        .option('--scope <nível>', 'onde o import vale: company (empresa) ou area')
        .option('--area <id>', 'a área (nexo brain areas); vale com o nível area')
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

function addChangeCommands(brain: Command, context: CliContext): void {
    brain
        .command('edit')
        .description('Edita uma skill por item: soma, atualiza ou remove um item; nenhuma outra linha muda')
        .argument(LEVEL, LEVEL_HELP)
        .argument('<skill>', 'id da skill')
        .option('--add-always <texto>', 'soma um item em "sempre" (repita)', collect, [])
        .option('--add-never <texto>', 'soma um item em "nunca" (repita)', collect, [])
        .option('--update-always <troca>', 'troca um item de "sempre": "atual => novo" (repita)', collect, [])
        .option('--update-never <troca>', 'troca um item de "nunca": "atual => novo" (repita)', collect, [])
        .option('--remove-always <texto>', 'tira um item de "sempre" (repita)', collect, [])
        .option('--remove-never <texto>', 'tira um item de "nunca" (repita)', collect, [])
        .option('--confirm-shrink', 'confirma a edição que tira item')
        .option('--confirm-replace', 'troca a skill que a edição contradiz, se o Cérebro oferecer (dá para desfazer)')
        .action(async (level: string, skillId: string, _options: BrainOptions, command: Command) => {
            await brainEdit(context, level, skillId, command.optsWithGlobals());
        });
    brain
        .command('remove')
        .description('Apaga uma skill de qualquer nível (a pessoal dá para restaurar em 30 dias, pelo app)')
        .argument(LEVEL, LEVEL_HELP)
        .argument('<skill>', 'id da skill')
        .option('-y, --yes', 'apaga sem perguntar (só depois do sim da pessoa)')
        .action(async (level: string, skillId: string, _options: BrainOptions, command: Command) => {
            await brainRemove(context, level, skillId, command.optsWithGlobals());
        });
}

export function addBrainCommands(program: Command, context: CliContext): void {
    const brain: Command = program
        .command('brain')
        .alias('cerebro')
        .description('O Cérebro: as skills da empresa, das áreas e dos times, criadas por texto livre ou pela ideia e editadas por item');
    addReadCommands(brain, context);
    addWriteCommands(brain, context);
    addImportCommand(brain, context);
    addChangeCommands(brain, context);
}
