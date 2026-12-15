import type { Command } from 'commander';
import { erpAction, erpList, erpNote, erpQuery } from './commands/erp.js';
import type { ErpOptions } from './commands/erp.js';
import { addDecisionCommands } from './connect/decision-options.js';
import { legacyApproval } from './connect/legacy-approval.js';
import type { CliContext } from './context.js';

const TARGET: string = '<operação>';
const TARGET_HELP: string = 'id (<conector>:<chave>) ou chave da operação (veja `nexo erp list`)';
const ARGS: string = '--args <json|@arquivo>';
const ARGS_HELP: string = 'argumentos da operação: um objeto JSON, ou @arquivo';

function addNoteCommand(erp: Command, context: CliContext): void {
    erp.command('note')
        .description(
            'Grava ou apaga a nota da empresa numa operação ou num campo dela, depois do sim de uma pessoa: mostra o antes e o depois'
        )
        .argument(TARGET, TARGET_HELP)
        .argument('[texto]', 'o texto da nota (até 500 caracteres)')
        .option('--field <campo>', 'o argumento ou o campo de saída da operação; sem ele, a nota é da operação')
        .option('--remove', 'apaga a nota')
        .addOption(legacyApproval('--confirm'))
        .action(async (target: string, text: string | undefined, _options: ErpOptions, command: Command) => {
            await erpNote(context, target, text, command.optsWithGlobals());
        });
}

export function addErpCommands(program: Command, context: CliContext): void {
    const erp: Command = program
        .command('erp')
        .description('Operações de ERP dos conectores: consultar e agir no outro sistema, como a pessoa que pede');
    addDecisionCommands(erp, 'erp', context);
    erp.command('list')
        .description('As operações de ERP que você alcança: id, chave, tipo, conector e argumentos')
        .argument('[busca]', 'palavras da chave, do nome ou do conector')
        .action(async (search: string | undefined, _options: ErpOptions, command: Command) => {
            await erpList(context, search, command.optsWithGlobals());
        });
    erp.command('query')
        .description('Roda uma consulta e mostra o resultado (--json traz tudo)')
        .argument(TARGET, TARGET_HELP)
        .option(ARGS, ARGS_HELP)
        .action(async (target: string, _options: ErpOptions, command: Command) => {
            await erpQuery(context, target, command.optsWithGlobals());
        });
    erp.command('action')
        .description(
            'Pede uma gravação no outro sistema: mostra o conector, a operação e cada valor, e só grava depois do sim de uma pessoa'
        )
        .argument(TARGET, TARGET_HELP)
        .option(ARGS, ARGS_HELP)
        .addOption(legacyApproval('--confirm <token>'))
        .action(async (target: string, _options: ErpOptions, command: Command) => {
            await erpAction(context, target, command.optsWithGlobals());
        });
    addNoteCommand(erp, context);
}
