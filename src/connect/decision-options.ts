import type { Command } from 'commander';
import type { CliContext, GlobalOptions } from '../context.js';
import { usageError } from '../errors.js';
import { decideRequest } from './change-requests.js';
import type { Channel } from './change-requests.js';

interface DecisionOptions extends GlobalOptions {
    readonly confirmar?: string;
    readonly recusar?: string;
    readonly connector?: string;
}

function onlyOnce(flag: string): (value: string, previous: string | undefined) => string {
    return (value: string, previous: string | undefined): string => {
        if (previous !== undefined) {
            throw usageError(`Use ${flag} uma vez só, com o id do pedido que você viu na prévia.`);
        }
        return value;
    };
}

function checkDecision(group: Command, action: Command): void {
    const options: DecisionOptions = group.opts();
    if (options.confirmar === undefined && options.recusar === undefined) {
        return;
    }
    if (group !== action || options.connector !== undefined) {
        throw usageError('Use --confirmar ou --recusar só com o id do pedido, sem subcomando nem --connector.');
    }
    if (options.confirmar !== undefined && options.recusar !== undefined) {
        throw usageError('Escolha entre --confirmar e --recusar.');
    }
}

export function addDecisionOptions(group: Command, channel: Channel, context: CliContext): void {
    group
        .helpCommand('help [comando]', 'mostra a ajuda de um comando')
        .option('--confirmar <id>', 'confirma o pedido uma vez, só com o sim da pessoa depois da prévia', onlyOnce('--confirmar'))
        .option('--recusar <id>', 'recusa o pedido sem aplicar a mudança', onlyOnce('--recusar'))
        .allowExcessArguments(true)
        .hook('preAction', checkDecision)
        .action(async (_options: DecisionOptions, command: Command) => {
            if (command.args.length > 0) {
                (command as unknown as { unknownCommand(): never }).unknownCommand();
            }
            const options: DecisionOptions = command.optsWithGlobals();
            const id: string | undefined = options.confirmar ?? options.recusar;
            if (id === undefined) {
                command.help({ error: true });
            }
            await decideRequest(context, channel, id, options.confirmar !== undefined, options);
        });
}
