/** O nome de cada mudança no pedido do `/v1/connect/confirmations`. */
export const REQUESTED_CHANGES = {
    publish: 'publicar',
    enable: 'ligar',
    pause: 'pausar',
    undo: 'desfazer',
    runNow: 'rodar_agora',
    initialLoad: 'carga_inicial',
    restore: 'restaurar_versao',
    fixQuarantine: 'corrigir_quarentena',
    discardQuarantine: 'descartar_quarentena',
    reprocessQuarantine: 'reprocessar',
    confirmWrite: 'confirmar_escrita_externa',
    confirmWriteHost: 'confirmar_escrita_no_host',
    revokeWriteHost: 'revogar_escrita_no_host',
    removeOAuthClient: 'remover_cliente_oauth',
    renewEmail: 'renovar_email',
    renewWebhook: 'renovar_webhook',
    revokeAgent: 'revogar_agente',
    delete: 'apagar'
} as const;

export type RequestedChange = (typeof REQUESTED_CHANGES)[keyof typeof REQUESTED_CHANGES];

/** A mudança pedida, o conector (ou o agente local) e o alvo dela. */
export type ChangeAsk = {
    readonly change: RequestedChange;
} & ({ readonly connectorId: string } | { readonly agentId: string }) &
    Readonly<Record<string, unknown>>;

/** O pedido como o Nexo o devolve: o que muda, onde a pessoa confirma e, depois de feito, o resultado. */
export interface ChangeRequestView {
    readonly id: string;
    readonly status: string;
    readonly agentId: string | null;
    readonly subjectName: string;
    readonly title: string;
    readonly changes: readonly string[];
    readonly link: string;
    readonly expiresAt: string;
    readonly failure: { readonly code: string; readonly message: string } | null;
    readonly result: unknown;
}
