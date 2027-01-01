import { currentSession, profileName } from '../config/session.js';
import type { Session } from '../config/session.js';
import { clientOf, printJson, printLine } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { loadDocsBundle } from './docs.js';
import type { DocBundle } from '../docs/pages.js';
import { normalized } from '../docs/pages.js';
import { searchPages } from '../docs/search.js';
import type { SearchHit } from '../docs/search.js';
import { bundledSkills } from '../skills/skill-files.js';
import type { Skill } from '../skills/skill-files.js';
import { unwrappedDataOf } from '../tools/call-tool.js';
import type { ToolResult } from '../tools/call-tool.js';
import type { CatalogState } from '../tools/catalog-state.js';
import type { ToolCommand } from '../tools/catalog.types.js';
import { terminalSafe } from '../tools/terminal-text.js';

export interface BriefOptions extends GlobalOptions {
    readonly online?: boolean;
}

interface BriefPayload {
    readonly topic: string | null;
    readonly hasSession: boolean;
    readonly loggedIn: boolean;
    readonly dataMapLoaded: boolean;
    readonly catalogFailure: string | null;
    readonly session: unknown;
    readonly dataMap: unknown;
    readonly docs: readonly { readonly show: string; readonly title: string; readonly section: string | null; readonly snippet: string }[];
    readonly tools: readonly { readonly name: string; readonly server: string; readonly kind: string; readonly command: string }[];
    readonly skills: readonly { readonly name: string; readonly description: string }[];
}

async function safeGetMe(context: CliContext, session: Session): Promise<unknown> {
    try {
        return (await clientOf(context, session).request({ method: 'GET', path: '/v1/me' })).body;
    } catch {
        return null;
    }
}

async function safeGetDataMap(context: CliContext, session: Session): Promise<unknown> {
    try {
        const response: { readonly body: unknown } = await clientOf(context, session).request({
            method: 'POST',
            path: '/v1/tools/brain_read',
            query: { server: 'nexo' },
            body: { input: { acao: 'data_map' } }
        });
        const result: ToolResult = typeof response.body === 'object' && response.body !== null ? response.body : {};
        return result.isError === true ? null : unwrappedDataOf(result);
    } catch {
        return null;
    }
}

function commandOf(entry: ToolCommand): string {
    return entry.path === null ? `nexo tool ${entry.tool.name} --server ${entry.tool.server}` : `nexo ${entry.path.join(' ')}`;
}

function relevantTools(catalog: CatalogState, topic: string | null): BriefPayload['tools'] {
    if (topic === null) {
        return catalog.commands.slice(0, 12).map((entry: ToolCommand) => ({
            name: entry.tool.name,
            server: entry.tool.server,
            kind: entry.tool.kind,
            command: commandOf(entry)
        }));
    }
    const terms: readonly string[] = normalized(topic)
        .split(/[^a-z0-9_.-]+/)
        .filter((term: string) => term.length > 2);
    return catalog.commands
        .filter((entry: ToolCommand) => {
            const text: string = normalized(`${entry.tool.name} ${entry.tool.title ?? ''} ${entry.tool.description ?? ''}`);
            return terms.some((term: string) => text.includes(term));
        })
        .slice(0, 10)
        .map((entry: ToolCommand) => ({
            name: entry.tool.name,
            server: entry.tool.server,
            kind: entry.tool.kind,
            command: commandOf(entry)
        }));
}

function relevantSkills(topic: string | null): BriefPayload['skills'] {
    const all: readonly Skill[] = bundledSkills();
    if (topic === null) {
        return all.map((skill: Skill) => ({ name: skill.name, description: skill.description }));
    }
    const terms: readonly string[] = normalized(topic)
        .split(/[^a-z0-9_-]+/)
        .filter((term: string) => term.length > 2);
    const matched: readonly Skill[] = all.filter((skill: Skill) => {
        const text: string = normalized(`${skill.name} ${skill.description}`);
        return terms.some((term: string) => text.includes(term));
    });
    return (matched.length > 0 ? matched : all).map((skill: Skill) => ({ name: skill.name, description: skill.description }));
}

function printDataMapCounts(context: CliContext, dataMap: unknown): void {
    if (dataMap === null || typeof dataMap !== 'object') {
        return;
    }
    const map: Readonly<Record<string, unknown>> = dataMap as Readonly<Record<string, unknown>>;
    const count = (key: string): number => (Array.isArray(map[key]) ? (map[key] as readonly unknown[]).length : 0);
    printLine(
        context,
        `Mapa vivo: ${String(count('pipelines'))} funis, ${String(count('fields'))} campos, ${String(count('customObjects'))} objetos personalizados, ${String(count('connectors'))} conectores.`
    );
}

function printBriefLists(context: CliContext, payload: BriefPayload): void {
    if (payload.docs.length > 0) {
        printLine(context, '\n## Regras e guias relevantes');
        for (const doc of payload.docs) {
            printLine(context, `- ${doc.show} (${doc.section ?? doc.title}): ${doc.snippet}`);
        }
    }
    if (payload.tools.length > 0) {
        printLine(context, '\n## Ferramentas sugeridas');
        for (const tool of payload.tools) {
            printLine(context, `- ${tool.name} (${tool.server}, ${tool.kind}): \`${tool.command}\``);
        }
    }
    printLine(context, '\n## Skills de produto');
    for (const skill of payload.skills) {
        printLine(context, `- ${skill.name}: ${terminalSafe(skill.description)}`);
    }
}

function sessionSummaryOf(payload: BriefPayload): string {
    if (!payload.hasSession) {
        return 'Sessão: sem login (rode `nexo login`).';
    }
    if (!payload.loggedIn) {
        return 'Sessão: credencial inválida ou expirada (rode `nexo login` ou confira NEXO_TOKEN).';
    }
    return payload.dataMapLoaded
        ? 'Sessão: autenticado (mapa de dados carregado).'
        : 'Sessão: autenticado (mapa de dados indisponível neste acesso).';
}

function printSummary(context: CliContext, payload: BriefPayload): void {
    printLine(context, payload.topic === null ? '# Briefing do Nexo\n' : `# Briefing do Nexo: ${payload.topic}\n`);
    printLine(context, sessionSummaryOf(payload));
    if (payload.catalogFailure !== null) {
        printLine(context, `Catálogo: ${terminalSafe(payload.catalogFailure)}`);
    }
    printDataMapCounts(context, payload.dataMap);
    printBriefLists(context, payload);
}

/** Reúne sessão, mapa vivo de dados da empresa, regras/docs, ferramentas do acesso e skills em uma única chamada. */
export async function briefContext(context: CliContext, catalog: CatalogState, topic: string | null, options: BriefOptions): Promise<void> {
    const session: Session | null = currentSession(context.store, profileName(options.profile, context.env), context.env);
    const [me, dataMap, bundle]: [unknown, unknown, DocBundle] = await Promise.all([
        session === null ? Promise.resolve(null) : safeGetMe(context, session),
        session === null ? Promise.resolve(null) : safeGetDataMap(context, session),
        loadDocsBundle(context, options.online === true)
    ]);
    const hits: readonly SearchHit[] = topic === null ? [] : searchPages(bundle.pages, topic, 5);
    const payload: BriefPayload = {
        topic,
        hasSession: session !== null,
        loggedIn: me !== null,
        dataMapLoaded: dataMap !== null,
        catalogFailure: catalog.failure,
        session: me,
        dataMap,
        docs: hits.map((hit: SearchHit) => ({
            show: hit.section === null ? hit.page.slug : `${hit.page.slug}#${hit.section.slug}`,
            title: hit.page.title,
            section: hit.section?.title ?? null,
            snippet: hit.snippet
        })),
        tools: relevantTools(catalog, topic),
        skills: relevantSkills(topic)
    };
    if (options.json === true) {
        printJson(context, payload);
        return;
    }
    printSummary(context, payload);
}
