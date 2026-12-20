/** O nome de cada mudança no pedido do `/v1/connect/confirmations`; a gravação no ERP tem rota própria. */
export const REQUESTED_CHANGES = {
    publish: 'publicar',
    approveHosts: 'aprovar_hosts',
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
    discardExample: 'descartar_exemplo',
    noteOperation: 'anotar_operacao',
    removeNote: 'apagar_nota_da_operacao',
    renewEmail: 'renovar_email',
    renewWebhook: 'renovar_webhook',
    revokeAgent: 'revogar_agente',
    rename: 'renomear',
    delete: 'apagar',
    publishApp: 'publicar_app',
    unpublishApp: 'tirar_app_do_ar',
    updateApp: 'mudar_app',
    deleteApp: 'apagar_app'
} as const;

export type RequestedChange = (typeof REQUESTED_CHANGES)[keyof typeof REQUESTED_CHANGES];

/** A mudança pedida, o conector (o agente local ou o app) e o alvo dela. */
export type ChangeAsk = {
    readonly change: RequestedChange;
} & ({ readonly connectorId: string } | { readonly agentId: string } | { readonly appId: string }) &
    Readonly<Record<string, unknown>>;

/** A gravação no ERP pedida: a ação do conector e os valores exatos. */
export interface ErpActionAsk {
    readonly id: string;
    readonly args: Readonly<Record<string, unknown>>;
}

/** O pedido como o Nexo o devolve: o que muda, onde a pessoa confirma e, depois de feito, o resultado. */
export interface ChangeRequestView {
    readonly id: string;
    readonly status: 'pending' | 'running' | 'done' | 'refused' | 'expired' | 'failed';
    readonly agentId: string | null;
    readonly subjectName: string;
    readonly title: string;
    readonly changes: readonly string[];
    readonly link: string;
    readonly expiresAt: string;
    readonly failure: { readonly code: string; readonly message: string } | null;
    readonly result: unknown;
}
