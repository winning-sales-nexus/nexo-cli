import { readFileSync } from 'node:fs';
import { Argument, InvalidArgumentError, Option } from 'commander';
import type { Command } from 'commander';
import { kebabOf } from './command-names.js';
import type { CatalogTool, SchemaProperty } from './catalog.types.js';
import { terminalSafe } from './terminal-text.js';

/** Flags da própria CLI: uma propriedade com o mesmo nome fica só no `--input`. */
const RESERVED_FLAGS: ReadonlySet<string> = new Set(['help', 'json', 'data', 'profile', 'yes', 'input', 'server', 'version']);

/** Como cada opção gerada volta para a entrada da ferramenta: o nome do atributo no commander e a propriedade do schema. */
export interface GeneratedInput {
    readonly properties: ReadonlyMap<string, string>;
    readonly positional: string | null;
}

function baseType(property: SchemaProperty): string {
    const type: string | readonly string[] | undefined = property.type;
    if (typeof type === 'string') {
        return type;
    }
    return type?.find((candidate: string) => candidate !== 'null') ?? 'unknown';
}

function looseValue(value: string): unknown {
    return /^\s*[[{]/.test(value) ? parsedJson(value) : value;
}

function parsedJson(value: string): unknown {
    try {
        return JSON.parse(value) as unknown;
    } catch {
        throw new InvalidArgumentError('Esperava JSON.');
    }
}

function parsedNumber(value: string): number {
    const parsed: number = Number(value.replace(',', '.'));
    if (value.trim() === '' || Number.isNaN(parsed)) {
        throw new InvalidArgumentError('Esperava um número.');
    }
    return parsed;
}

function parsedBoolean(value: string | undefined): boolean {
    if (value === undefined || /^(true|sim|s|yes|y|1)$/i.test(value)) {
        return true;
    }
    if (/^(false|não|nao|n|no|0)$/i.test(value)) {
        return false;
    }
    throw new InvalidArgumentError('Esperava true ou false.');
}

function scalarParser(type: string): (value: string) => unknown {
    if (type === 'number' || type === 'integer') {
        return parsedNumber;
    }
    if (type === 'object' || type === 'array') {
        return parsedJson;
    }
    return type === 'unknown' ? looseValue : (value: string) => value;
}

function acceptsNull(property: SchemaProperty): boolean {
    return Array.isArray(property.type) && property.type.includes('null');
}

function isFileField(property: SchemaProperty): boolean {
    return baseType(property) === 'string' && property.contentEncoding === 'base64';
}

/** O `null` de um campo de arquivo: o commander troca um `null` do parser por `''`, então ele volta como esta marca. */
const REMOVED: unique symbol = Symbol('removido');

/** Um campo de arquivo: o caminho (com ou sem `@`) vira o conteúdo em base64; `null`, quando o campo aceita, tira o arquivo. */
function fileParser(property: SchemaProperty): (value: string) => string | typeof REMOVED {
    return (value: string) => {
        if (value === 'null' && acceptsNull(property)) {
            return REMOVED;
        }
        const path: string = value.startsWith('@') ? value.slice(1) : value;
        try {
            return readFileSync(path).toString('base64');
        } catch {
            throw new InvalidArgumentError(`Não consegui ler o arquivo ${terminalSafe(path)}.`);
        }
    };
}

function choicesOf(property: SchemaProperty | undefined): readonly string[] {
    return (property?.enum ?? []).filter((value: unknown): value is string => typeof value === 'string');
}

function describedAs(property: SchemaProperty, required: boolean): string {
    const type: string = baseType(property);
    const json: string = type === 'object' || baseType(property.items ?? {}) === 'object' ? ' (JSON)' : '';
    const itemChoices: readonly string[] = choicesOf(property.items);
    const values: string = itemChoices.length > 0 ? ` (valores: ${itemChoices.join(', ')})` : '';
    return terminalSafe(`${property.description ?? ''}${json}${values}${required ? ' (obrigatório)' : ''}`).trim();
}

const FLAG_SHAPE: RegExp = /^[a-z0-9][a-z0-9-]*$/;

/**
 * A flag de uma propriedade: `--campo-com-hifen`. Um nome que o commander leria como negação (`noReply` → `--no-reply`)
 * ganha o prefixo `prop-` (`--prop-no-reply`); um nome fora de letras, números e hífen fica só no `--input`.
 */
export function flagOf(name: string): string | null {
    const kebab: string = kebabOf(name);
    if (!FLAG_SHAPE.test(kebab) || RESERVED_FLAGS.has(kebab)) {
        return null;
    }
    return kebab === 'no' || kebab.startsWith('no-') ? `--prop-${kebab}` : `--${kebab}`;
}

function optionFor(flag: string, property: SchemaProperty, required: boolean): Option {
    const type: string = baseType(property);
    const description: string = describedAs(property, required);
    if (type === 'boolean') {
        return new Option(`${flag} [sim|não]`, description).argParser(parsedBoolean);
    }
    if (isFileField(property)) {
        const removal: string = acceptsNull(property) ? '; null tira' : '';
        const media: string = property.contentMediaType === undefined ? '' : ` ${property.contentMediaType}`;
        return new Option(`${flag} <arquivo>`, `${description} (caminho do arquivo${media}${removal})`.trim()).argParser(
            fileParser(property)
        );
    }
    if (type === 'array') {
        const parse: (value: string) => unknown = scalarParser(baseType(property.items ?? {}));
        return new Option(`${flag} <valor>`, `${description} (repita para mais de um)`.trim()).argParser(
            (value: string, previous: unknown) => [...(Array.isArray(previous) ? (previous as unknown[]) : []), parse(value)]
        );
    }
    const option: Option = new Option(`${flag} <valor>`, description).argParser(scalarParser(type));
    const choices: readonly string[] = choicesOf(property);
    return choices.length > 0 && type === 'string' ? option.choices(choices) : option;
}

/** A propriedade que também vale como argumento: a única obrigatória, quando ela é um id (`nexo deals brief <dealId>`). */
export function positionalOf(tool: CatalogTool): string | null {
    const required: readonly string[] = tool.inputSchema.required ?? [];
    const only: string | undefined = required.length === 1 ? required[0] : undefined;
    const property: SchemaProperty | undefined = only === undefined ? undefined : tool.inputSchema.properties?.[only];
    if (only === undefined || property === undefined || baseType(property) !== 'string') {
        return null;
    }
    return only === 'id' || only.endsWith('Id') ? only : null;
}

/** Põe no comando as opções tiradas do `inputSchema` e devolve como ler a entrada de volta. */
export function addSchemaOptions(command: Command, tool: CatalogTool): GeneratedInput {
    const required: ReadonlySet<string> = new Set(tool.inputSchema.required ?? []);
    const properties: Map<string, string> = new Map();
    const positional: string | null = positionalOf(tool);
    const positionalFlag: string | null = positional === null ? null : flagOf(positional);
    if (positional !== null && positionalFlag !== null) {
        command.addArgument(new Argument(`[${positional}]`, `o mesmo que ${positionalFlag}`));
    }
    Object.entries(tool.inputSchema.properties ?? {}).forEach(([name, property]: [string, SchemaProperty]) => {
        const flag: string | null = flagOf(name);
        if (flag === null || command.options.some((existing: Option) => existing.long === flag)) {
            return;
        }
        const option: Option = optionFor(flag, property, required.has(name));
        command.addOption(option);
        properties.set(option.attributeName(), name);
    });
    return { properties, positional: positionalFlag === null ? null : positional };
}

/** A entrada da ferramenta: o `--input` como base, cada opção dada por cima e o argumento posicional, se houver. */
export function inputOf(
    generated: GeneratedInput,
    base: Readonly<Record<string, unknown>>,
    options: Readonly<Record<string, unknown>>,
    positional: string | undefined
): Record<string, unknown> {
    const input: Record<string, unknown> = { ...base };
    generated.properties.forEach((property: string, attribute: string) => {
        const value: unknown = options[attribute];
        if (value !== undefined) {
            input[property] = value === REMOVED ? null : value;
        }
    });
    if (generated.positional !== null && positional !== undefined) {
        input[generated.positional] = positional;
    }
    return input;
}
