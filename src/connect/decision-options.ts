import type { Command } from 'commander';
import type { CliContext, GlobalOptions } from '../context.js';
import { decideRequest } from './change-requests.js';
import type { Channel } from './change-requests.js';

export function addDecisionCommands(group: Command, channel: Channel, context: CliContext): void {
    group
        .command('confirmar')
        .description('Confirma o pedido uma vez, só com o sim da pessoa depois da prévia')
        .argument('<id>', 'id do pedido mostrado na prévia')
        .action(async (id: string, _options: GlobalOptions, command: Command) => {
            await decideRequest(context, channel, id, true, command.optsWithGlobals());
        });
    group
        .command('recusar')
        .description('Recusa o pedido sem aplicar a mudança')
        .argument('<id>', 'id do pedido mostrado na prévia')
        .action(async (id: string, _options: GlobalOptions, command: Command) => {
            await decideRequest(context, channel, id, false, command.optsWithGlobals());
        });
}
