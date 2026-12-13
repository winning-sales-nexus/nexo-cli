import { Option } from 'commander';

/**
 * Opção que só vale contra uma API sem a rota de pedidos de mudança (CU12): continua lida, fora da ajuda e da referência. Com a
 * rota, o comando a recusa.
 */
export function legacyApproval(flags: '--confirm' | '--confirm <token>' | '-y, --yes'): Option {
    return new Option(flags).hideHelp();
}
