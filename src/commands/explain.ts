import { printJson, printLine } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { loadDocsBundle } from './docs.js';
import type { DocBundle } from '../docs/pages.js';
import { normalized } from '../docs/pages.js';
import { searchPages } from '../docs/search.js';
import type { SearchHit } from '../docs/search.js';
import type { CatalogState } from '../tools/catalog-state.js';
import type { CatalogTool, SchemaProperty, ToolCommand } from '../tools/catalog.types.js';
import { terminalSafe } from '../tools/terminal-text.js';

export interface ExplainOptions extends GlobalOptions {
    readonly online?: boolean;
}

interface ExplainedField {
    readonly name: string;
    readonly required: boolean;
    readonly type: string;
    readonly enum?: readonly unknown[];
    readonly description?: string;
}

interface ExplainedTool {
    readonly name: string;
    readonly server: string;
    readonly kind: 'read' | 'write';
    readonly command: string;
    readonly title: string | null;
    readonly description: string | null;
    readonly operations: readonly string[];
    readonly confirmation: string | null;
    readonly fields: readonly ExplainedField[];
}

interface ExplainedDoc {
    readonly show: string;
    readonly slug: string;
    readonly kind: string | null;
    readonly title: string;
    readonly section: string | null;
    readonly snippet: string;
    readonly routes: readonly string[];
    readonly operations: readonly string[];
    readonly tools: readonly string[];
}

function commandOf(entry: ToolCommand): string {
    return entry.path === null ? `nexo tool ${entry.tool.name} --server ${entry.tool.server}` : `nexo ${entry.path.join(' ')}`;
}

function fieldTypeOf(prop: SchemaProperty): string {
    if (Array.isArray(prop.type)) {
        return prop.type.join(' | ');
    }
    return typeof prop.type === 'string' ? prop.type : 'unknown';
}

function fieldsOf(tool: CatalogTool): readonly ExplainedField[] {
    const required: ReadonlySet<string> = new Set(tool.inputSchema.required ?? []);
    return Object.entries(tool.inputSchema.properties ?? {}).map(([name, prop]: [string, SchemaProperty]): ExplainedField => ({
        name,
        required: required.has(name),
        type: fieldTypeOf(prop),
        ...(prop.enum === undefined ? {} : { enum: prop.enum }),
        ...(prop.description === undefined ? {} : { description: prop.description })
    }));
}

function explainTool(entry: ToolCommand): ExplainedTool {
    const tool: CatalogTool = entry.tool;
    const confirmation: string | null =
        tool.confirmation === null ? null : `${tool.confirmation.field} (${tool.confirmation.required ? 'obrigatório' : 'opcional'})`;
    return {
        name: tool.name,
        server: tool.server,
        kind: tool.kind,
        command: commandOf(entry),
        title: tool.title,
        description: tool.description,
        operations: tool.operations ?? [],
        confirmation,
        fields: fieldsOf(tool)
    };
}

function termScoreOf(haystack: string, wanted: string): number {
    const terms: readonly string[] = wanted.split(/[^a-z0-9_.-]+/).filter((term: string) => term.length > 2);
    if (terms.length === 0) {
        return 0;
    }
    const hits: number = terms.filter((term: string) => haystack.includes(term)).length;
    return hits === 0 ? 0 : hits * 5;
}

function toolScore(entry: ToolCommand, target: string): number {
    const wanted: string = normalized(target).trim();
    const name: string = normalized(entry.tool.name);
    const kebab: string = name.replace(/_/g, '-');
    if (name === wanted || kebab === wanted) {
        return 100;
    }
    if (name.includes(wanted) || kebab.includes(wanted)) {
        return 50;
    }
    const ops: string = (entry.tool.operations ?? []).join(' ');
    const text: string = normalized(`${name} ${kebab} ${entry.tool.title ?? ''} ${entry.tool.description ?? ''} ${ops}`);
    return text.includes(wanted) ? 10 : termScoreOf(text, wanted);
}

function matchingTools(catalog: CatalogState, target: string): readonly ExplainedTool[] {
    return catalog.commands
        .map((entry: ToolCommand) => ({ entry, score: toolScore(entry, target) }))
        .filter((item: { readonly score: number }) => item.score > 0)
        .sort((left: { readonly score: number }, right: { readonly score: number }) => right.score - left.score)
        .slice(0, 5)
        .map((item: { readonly entry: ToolCommand }) => explainTool(item.entry));
}

function explainHit(hit: SearchHit): ExplainedDoc {
    return {
        show: hit.section === null ? hit.page.slug : `${hit.page.slug}#${hit.section.slug}`,
        slug: hit.page.slug,
        kind: hit.page.kind ?? null,
        title: hit.page.title,
        section: hit.section?.title ?? null,
        snippet: hit.snippet,
        routes: hit.page.routes ?? [],
        operations: hit.page.operations ?? [],
        tools: hit.page.tools ?? []
    };
}

function printTools(context: CliContext, tools: readonly ExplainedTool[], catalog: CatalogState): void {
    if (tools.length === 0) {
        const note: string =
            catalog.manifest === null
                ? (catalog.failure ?? 'Sem catálogo carregado (rode `nexo login` para conferir ferramentas do seu acesso).')
                : 'Nenhuma ferramenta do seu acesso casou diretamente com o termo.';
        printLine(context, `## Ferramentas no seu acesso\n${note}`);
        return;
    }
    printLine(context, '## Ferramentas no seu acesso');
    for (const tool of tools) {
        printLine(context, `\n### ${tool.name} (${tool.server} · ${tool.kind})`);
        printLine(context, `Comando: \`${tool.command}\``);
        if (tool.description !== null) {
            printLine(context, terminalSafe(tool.description));
        }
        if (tool.operations.length > 0) {
            printLine(context, `Operações: ${tool.operations.join(', ')}`);
        }
        printToolFields(context, tool.fields);
    }
}

function printToolFields(context: CliContext, fields: readonly ExplainedField[]): void {
    for (const field of fields) {
        const req: string = field.required ? 'obrigatório' : 'opcional';
        const values: string = field.enum === undefined ? '' : ` [${field.enum.map(String).join(' | ')}]`;
        const desc: string = field.description === undefined ? '' : ` — ${terminalSafe(field.description)}`;
        printLine(context, `  - ${field.name} (${field.type}, ${req})${values}${desc}`);
    }
}

function printDocs(context: CliContext, docs: readonly ExplainedDoc[]): void {
    printLine(context, '\n## Regras e documentação');
    if (docs.length === 0) {
        printLine(context, 'Nenhuma página de documentação encontrada.');
        return;
    }
    for (const doc of docs) {
        const label: string = doc.section === null ? doc.title : `${doc.title} › ${doc.section}`;
        printLine(context, `- ${doc.show} (${label})\n    ${doc.snippet}`);
    }
    printLine(context, '\nAbra uma seção com `nexo docs show <página>#<seção>`.');
}

/** Explica um recurso, ferramenta, rota ou regra do Nexo cruzando catálogo do acesso + documentação/regras. */
export async function explainTarget(context: CliContext, catalog: CatalogState, target: string, options: ExplainOptions): Promise<void> {
    const bundle: DocBundle = await loadDocsBundle(context, options.online === true);
    const tools: readonly ExplainedTool[] = matchingTools(catalog, target);
    const docs: readonly ExplainedDoc[] = searchPages(bundle.pages, target, 5).map(explainHit);
    if (options.json === true) {
        printJson(context, {
            target,
            catalogLoaded: catalog.manifest !== null,
            catalogFailure: catalog.failure,
            tools,
            docs
        });
        return;
    }
    printLine(context, `# ${target}\n`);
    printTools(context, tools, catalog);
    printDocs(context, docs);
}
