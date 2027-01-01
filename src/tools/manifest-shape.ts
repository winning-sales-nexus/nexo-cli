import type { CatalogTool, InputSchema, SchemaProperty, ToolConfirmation, ToolManifest } from './catalog.types.js';

const TOOL_NAME: RegExp = /^[A-Za-z0-9_]{1,80}$/;
const SERVER_NAME: RegExp = /^[a-z0-9_-]{1,40}$/;

type Fields = Readonly<Record<string, unknown>>;

function fieldsOf(value: unknown): Fields | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null;
}

function textOrNull(value: unknown): string | null {
    return typeof value === 'string' ? value : null;
}

function strings(value: unknown): readonly string[] | undefined {
    return Array.isArray(value) ? value.filter((item: unknown): item is string => typeof item === 'string') : undefined;
}

function propertyOf(value: unknown): SchemaProperty | null {
    const fields: Fields | null = fieldsOf(value);
    if (fields === null) {
        return null;
    }
    const type: string | readonly string[] | undefined = typeof fields.type === 'string' ? fields.type : strings(fields.type);
    const items: SchemaProperty | null = propertyOf(fields.items);
    return {
        ...(type === undefined ? {} : { type }),
        ...(typeof fields.description === 'string' ? { description: fields.description } : {}),
        ...(Array.isArray(fields.enum) ? { enum: fields.enum as readonly unknown[] } : {}),
        ...(typeof fields.contentEncoding === 'string' ? { contentEncoding: fields.contentEncoding } : {}),
        ...(typeof fields.contentMediaType === 'string' ? { contentMediaType: fields.contentMediaType } : {}),
        ...(items === null ? {} : { items })
    };
}

function schemaOf(value: unknown): InputSchema {
    const fields: Fields = fieldsOf(value) ?? {};
    const properties: Record<string, SchemaProperty> = {};
    Object.entries(fieldsOf(fields.properties) ?? {}).forEach(([name, raw]: [string, unknown]) => {
        const property: SchemaProperty | null = propertyOf(raw);
        if (property !== null) {
            properties[name] = property;
        }
    });
    const required: readonly string[] | undefined = strings(fields.required);
    return { type: 'object', properties, ...(required === undefined ? {} : { required }) };
}

function confirmationOf(value: unknown): ToolConfirmation | null | undefined {
    if (value === null) {
        return null;
    }
    const fields: Fields | null = fieldsOf(value);
    if (fields === null || typeof fields.field !== 'string' || typeof fields.required !== 'boolean') {
        return undefined;
    }
    return { field: fields.field, required: fields.required };
}

function hasIdentity(fields: Fields): boolean {
    const named: boolean = typeof fields.name === 'string' && TOOL_NAME.test(fields.name);
    const served: boolean = typeof fields.server === 'string' && SERVER_NAME.test(fields.server);
    return named && served && (fields.kind === 'read' || fields.kind === 'write');
}

/** Uma ferramenta do manifesto com a forma que a CLI lê; `null` quando falta o essencial (nome, servidor, tipo, confirmação). */
export function toolOf(value: unknown): CatalogTool | null {
    const fields: Fields | null = fieldsOf(value);
    if (fields === null || !hasIdentity(fields)) {
        return null;
    }
    const confirmation: ToolConfirmation | null | undefined = confirmationOf(fields.confirmation ?? null);
    if (confirmation === undefined) {
        return null;
    }
    const operations: readonly string[] | undefined = strings(fields.operations);
    const outputSchema: Fields | null = fieldsOf(fields.outputSchema);
    return {
        name: fields.name as string,
        server: fields.server as string,
        title: textOrNull(fields.title),
        description: textOrNull(fields.description),
        inputSchema: schemaOf(fields.inputSchema),
        ...(outputSchema === null ? {} : { outputSchema }),
        ...(operations === undefined ? {} : { operations }),
        ...(typeof fields.requiresServer === 'boolean' ? { requiresServer: fields.requiresServer } : {}),
        kind: fields.kind as 'read' | 'write',
        hints: fieldsOf(fields.hints),
        confirmation
    };
}

/** O manifesto conferido ferramenta a ferramenta: a que não tem a forma esperada sai, e as outras seguem. */
export function manifestOf(value: unknown): ToolManifest | null {
    const fields: Fields | null = fieldsOf(value);
    if (fields === null || typeof fields.version !== 'string' || !Array.isArray(fields.tools)) {
        return null;
    }
    const tools: readonly CatalogTool[] = (fields.tools as readonly unknown[]).flatMap((raw: unknown) => {
        const tool: CatalogTool | null = toolOf(raw);
        return tool === null ? [] : [tool];
    });
    return { version: fields.version, tools };
}
