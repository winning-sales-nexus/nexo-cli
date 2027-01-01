/** Uma propriedade do JSON Schema de entrada de uma ferramenta, só o que a CLI lê para montar a opção. */
export interface SchemaProperty {
    readonly type?: string | readonly string[];
    readonly description?: string;
    readonly enum?: readonly unknown[];
    readonly items?: SchemaProperty;
    /** `base64` num campo de arquivo (o ícone de um Nexo App): a CLI lê o arquivo do caminho dado e manda o conteúdo. */
    readonly contentEncoding?: string;
    readonly contentMediaType?: string;
}

export interface InputSchema {
    readonly type?: string;
    readonly properties?: Readonly<Record<string, SchemaProperty>>;
    readonly required?: readonly string[];
}

export interface ToolConfirmation {
    readonly field: string;
    readonly required: boolean;
}

/** Uma ferramenta do catálogo como o `GET /v1/tools` devolve (decisão 122 do nexu-api). */
export interface CatalogTool {
    readonly name: string;
    readonly server: string;
    readonly title: string | null;
    readonly description: string | null;
    readonly inputSchema: InputSchema;
    readonly outputSchema?: Readonly<Record<string, unknown>> | null;
    readonly operations?: readonly string[];
    readonly requiresServer?: boolean;
    readonly kind: 'read' | 'write';
    readonly hints: Readonly<Record<string, unknown>> | null;
    readonly confirmation: ToolConfirmation | null;
}

export interface ToolManifest {
    readonly version: string;
    readonly tools: readonly CatalogTool[];
}

/** De onde veio o manifesto desta execução: baixado agora, o do disco confirmado por 304, ou o do disco sem falar com a API. */
export type ManifestSource = 'network' | 'not_modified' | 'stale_cache';

export interface LoadedManifest {
    readonly manifest: ToolManifest;
    readonly source: ManifestSource;
}

/** Onde a ferramenta virou comando: o caminho (`deals find`) ou `null` quando um comando escrito à mão já ocupa o nome. */
export interface ToolCommand {
    readonly tool: CatalogTool;
    readonly path: readonly string[] | null;
}
