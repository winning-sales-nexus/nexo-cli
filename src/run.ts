import { CommanderError } from 'commander';
import type { Command } from 'commander';
import { printNotice } from './context.js';
import type { CliContext } from './context.js';
import { CliError } from './errors.js';
import { EXIT_CODES } from './exit-codes.types.js';
import type { ExitCode } from './exit-codes.types.js';
import { NexoApiError } from './http/problem.js';
import { buildProgram } from './program.js';
import { catalogFor, emptyCatalog } from './tools/catalog-state.js';
import type { CatalogState } from './tools/catalog-state.js';

function unknownCommandHint(context: CliContext, error: CommanderError, catalog: CatalogState): void {
    if (error.code !== 'commander.unknownCommand') {
        return;
    }
    if (catalog.failure !== null) {
        printNotice(context, catalog.failure);
        return;
    }
    printNotice(
        context,
        'Uma ferramenta fora do seu acesso não vira comando: `nexo tools` lista as suas; `nexo tool <nome>` chama pelo nome e a API diz o motivo.'
    );
}

function reportFailure(context: CliContext, error: unknown, json: boolean, catalog: CatalogState): ExitCode {
    if (error instanceof CommanderError) {
        unknownCommandHint(context, error, catalog);
        return error.exitCode === 0 ? EXIT_CODES.ok : EXIT_CODES.usage;
    }
    if (!(error instanceof CliError)) {
        printNotice(context, `Erro inesperado: ${error instanceof Error ? error.message : String(error)}`);
        return EXIT_CODES.failure;
    }
    if (json && error instanceof NexoApiError) {
        context.stderr.write(`${JSON.stringify(error.problem)}\n`);
        return error.exitCode;
    }
    printNotice(context, `Erro: ${error.message}`);
    if (error.hint !== null) {
        printNotice(context, error.hint);
    }
    return error.exitCode;
}

/** O programa com o catálogo; se gerar os comandos falhar, o programa sem eles, com o motivo: o comando à mão nunca quebra. */
export function programWith(context: CliContext, catalog: CatalogState): Command {
    try {
        return buildProgram(context, catalog);
    } catch (error: unknown) {
        const reason: string = error instanceof Error ? error.message : String(error);
        return buildProgram(context, emptyCatalog(`Os comandos do catálogo do Nexo não carregaram: ${reason}`));
    }
}

/** Todo comando, também os gerados, devolve o erro em vez de sair do processo (a ajuda de um subcomando incluída). */
function overrideExits(command: Command): Command {
    command.exitOverride();
    command.commands.forEach(overrideExits);
    return command;
}

export async function run(context: CliContext, argv: readonly string[]): Promise<ExitCode> {
    const catalog: CatalogState = await catalogFor(context, buildProgram(context), argv);
    const program: Command = overrideExits(programWith(context, catalog));
    try {
        await program.parseAsync([...argv], { from: 'user' });
        return EXIT_CODES.ok;
    } catch (error: unknown) {
        return reportFailure(context, error, argv.includes('--json'), catalog);
    }
}
