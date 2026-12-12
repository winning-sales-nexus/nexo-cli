export const DOCUMENT_AGENTS = ['proposal', 'contract'] as const;

export type DocumentAgent = (typeof DOCUMENT_AGENTS)[number];

export interface TemplateChoice {
    readonly id: string;
    readonly name: string;
    readonly format: string;
    readonly sectionCount: number | null;
    readonly contractType: string | null;
    readonly isDefault: boolean;
    readonly timesUsed: number;
    readonly ownUpload: boolean;
}

export interface TemplateChoices {
    readonly agent: DocumentAgent;
    readonly canAdd: boolean;
    readonly templates: readonly TemplateChoice[];
}

export interface TemplateUpload {
    readonly id: string;
    readonly name: string;
    readonly fileName: string;
    readonly shared: boolean;
    readonly state: 'reading' | 'ready' | 'failed';
    readonly failure: string | null;
}

export interface UploadTicket {
    readonly uploadId: string;
    readonly upload: { readonly url: string; readonly contentType: string };
}

export interface FileLink {
    readonly url: string;
    readonly expiresAt: string;
    readonly fileName?: string;
}
