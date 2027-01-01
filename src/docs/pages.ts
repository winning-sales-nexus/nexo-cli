export type DocKind = 'regra' | 'guia' | 'api' | 'mcp' | 'cli';

export interface DocPage {
    readonly slug: string;
    readonly title: string;
    readonly description: string;
    readonly body: string;
    readonly kind?: DocKind;
    readonly url?: string;
    readonly routes?: readonly string[];
    readonly operations?: readonly string[];
    readonly tools?: readonly string[];
}

export interface DocBundle {
    readonly source: string;
    readonly fetchedAt: string;
    readonly pages: readonly DocPage[];
}

const SECTION_ANCHOR: RegExp = /^\[Seção intitulada .*\]\(#.*\)$/;
const TABLE_ROW: RegExp = /^\s*\|.*\|\s*$/;
const CONTEXT_PREFIX_PATTERNS: readonly (readonly [RegExp, string])[] = [
    [/\/v1\/automations|\/automacoes\//i, 'automacoes'],
    [/\/v1\/connect|\/connect\//i, 'connect'],
    [/\/admin\/mcp|mcp-admin/i, 'mcp-admin'],
    [/\/connect\/mcp|mcp-connect/i, 'mcp-connect'],
    [/\/mcp\b|referencia\/mcp/i, 'mcp'],
    [/\bnexo\s+[a-z-]+\s+\[/i, 'cli']
];

export function normalized(text: string): string {
    return text
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase();
}

export function slugOf(title: string): string {
    return normalized(title)
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function startsPage(lines: readonly string[], index: number): boolean {
    return /^# \S/.test(lines[index] ?? '') && lines[index + 1] === '' && (lines[index + 2] ?? '').startsWith('> ');
}

function pageStarts(lines: readonly string[]): readonly number[] {
    const starts: number[] = [];
    let fenced: boolean = false;
    lines.forEach((line: string, index: number) => {
        if (line.startsWith('```')) {
            fenced = !fenced;
        }
        if (!fenced && startsPage(lines, index)) {
            starts.push(index);
        }
    });
    return starts;
}

function tightRow(line: string): string {
    const indent: string = line.slice(0, line.length - line.trimStart().length);
    return (
        indent +
        line
            .trim()
            .split(/(?<!\\)\|/)
            .map((cell: string) => cell.trim().replace(/^(:?)-{3,}(:?)$/, '$1---$2'))
            .join(' | ')
            .trim()
    );
}

function tightTables(lines: readonly string[]): readonly string[] {
    let fenced: boolean = false;
    return lines.map((line: string) => {
        if (line.trimStart().startsWith('```')) {
            fenced = !fenced;
        }
        return !fenced && TABLE_ROW.test(line) ? tightRow(line) : line;
    });
}

function pageAt(lines: readonly string[], start: number, end: number): DocPage {
    const title: string = (lines[start] ?? '').slice(2).trim();
    const description: string = (lines[start + 2] ?? '').slice(2).trim();
    const body: string = tightTables(lines.slice(start + 3, end).filter((line: string) => !SECTION_ANCHOR.test(line)))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    return { slug: slugOf(title), title, description, body };
}

function contextPrefixOf(page: DocPage): string | null {
    const sample: string = `${page.description}\n${page.body.slice(0, 600)}`;
    for (const [pattern, prefix] of CONTEXT_PREFIX_PATTERNS) {
        if (pattern.test(sample)) {
            return prefix;
        }
    }
    return null;
}

function uniqueSlugFor(page: DocPage, counts: ReadonlyMap<string, number>, taken: Set<string>): string {
    if ((counts.get(page.slug) ?? 0) <= 1 && !taken.has(page.slug)) {
        taken.add(page.slug);
        return page.slug;
    }
    const prefix: string | null = contextPrefixOf(page);
    const base: string = prefix === null ? page.slug : `${prefix}-${page.slug}`;
    if (!taken.has(base)) {
        taken.add(base);
        return base;
    }
    let suffix: number = 2;
    while (taken.has(`${base}-${String(suffix)}`)) {
        suffix += 1;
    }
    const resolved: string = `${base}-${String(suffix)}`;
    taken.add(resolved);
    return resolved;
}

function deduplicateSlugs(pages: readonly DocPage[]): readonly DocPage[] {
    const counts: Map<string, number> = new Map();
    for (const page of pages) {
        counts.set(page.slug, (counts.get(page.slug) ?? 0) + 1);
    }
    const taken: Set<string> = new Set();
    return pages.map((page: DocPage): DocPage => ({ ...page, slug: uniqueSlugFor(page, counts, taken) }));
}

const API_SLUGS: ReadonlySet<string> = new Set([
    'autenticacao',
    'limites-e-erros',
    'mudancas-da-api',
    'usar-a-api-por-http',
    'usar-a-api',
    'api-por-produto',
    'api-de-automacoes',
    'api-do-nexo-connect',
    'referencia-da-api',
    'autenticacao-escopos-e-limites',
    'codigos-de-erro'
]);

const CLI_SLUGS: ReadonlySet<string> = new Set([
    'cli',
    'cli-do-nexo',
    'automacoes-pela-cli',
    'referencia-dos-comandos',
    'nexo-connect-pela-cli',
    'a-cli-e-a-sua-ia'
]);

const MCP_SLUGS: ReadonlySet<string> = new Set([
    'visao-geral-do-mcp',
    'visao-geral-do-mcp-do-nexo-admin',
    'visao-geral-do-mcp-do-nexo-connect',
    'ferramentas-do-nexo-connect',
    'perfis-de-acesso-e-equipe',
    'configuracoes-regras-e-cobranca',
    'crm-e-integracoes',
    'alertas-e-links-de-paineis',
    'horarios-e-tipos-de-reuniao',
    'analises-e-paineis',
    'automacoes',
    'conversas-e-reunioes',
    'ponte-de-erp',
    'contexto-negocios-e-pipeline',
    'outras-ferramentas',
    'pessoas-e-contas',
    'propostas-contratos-e-outros-documentos',
    'registros-leads-e-prospeccao',
    'base-e-catalogo',
    'relatorios-e-arquivos',
    'referencia/ferramentas'
]);

const RULE_SLUGS: ReadonlySet<string> = new Set([
    'regras',
    'regras-de-negocio',
    'agenda-e-lembretes-pelo-nexo',
    'agentes-de-atendimento',
    'analises',
    'anuncios',
    'atendimento',
    'base-de-conhecimento',
    'busca',
    'campanhas',
    'catalogo-de-produtos',
    'cerebro',
    'clientes',
    'conferencia-de-alinhamento',
    'conta-e-acesso',
    'contas',
    'contexto-manual',
    'copiloto',
    'crm-conectado',
    'e-mail-de-prospeccao',
    'e-mail-do-vendedor',
    'forecast',
    'funis-e-fases-padronizadas',
    'guia-de-pontos-do-contrato',
    'higiene-do-dado',
    'indicadores',
    'kit-inicial',
    'lacunas-de-produto',
    'mensagens',
    'metas',
    'negocios',
    'notificacoes',
    'onboarding-e-primeiros-passos',
    'paineis',
    'pessoas-e-contatos',
    'pontos-da-call',
    'propostas-e-contratos-historicos-modelos-e-identidade-visual',
    'propostas-que-aprendem',
    'prospectos',
    'quem-pede-atencao',
    'radar-do-vendedor',
    'receita-assinaturas-e-faturas',
    'relatorios',
    'reunioes',
    'revisao-de-campos-e-escrita-no-crm',
    'scorecard-da-call',
    'segmentos-e-listas',
    'suporte-do-nexo',
    'tarefas-do-dia',
    'telefone',
    'tickets',
    'time-e-pauta-do-1-1',
    'whatsapp'
]);

function isApiSlug(slug: string): boolean {
    if (API_SLUGS.has(slug)) {
        return true;
    }
    return slug.endsWith('-referencia-da-api') || slug.endsWith('-codigos-de-erro') || slug.endsWith('-autenticacao-escopos-e-limites');
}

/** Tipo efetivo da página, usando `page.kind` quando presente ou inferindo pelo slug no bundle offline/fallback. */
export function inferKindOf(page: DocPage): DocKind {
    if (page.kind !== undefined) {
        return page.kind;
    }
    const slug: string = page.slug;
    if (RULE_SLUGS.has(slug) || slug.startsWith('regras/')) {
        return 'regra';
    }
    if (CLI_SLUGS.has(slug) || slug.startsWith('cli/') || slug.startsWith('cli-')) {
        return 'cli';
    }
    if (MCP_SLUGS.has(slug) || slug.startsWith('referencia/mcp')) {
        return 'mcp';
    }
    return isApiSlug(slug) ? 'api' : 'guia';
}

export function splitPages(fullText: string): readonly DocPage[] {
    const lines: readonly string[] = fullText.replace(/\r\n/g, '\n').split('\n');
    const starts: readonly number[] = pageStarts(lines);
    const raw: readonly DocPage[] = starts.map((start: number, position: number) =>
        pageAt(lines, start, starts[position + 1] ?? lines.length)
    );
    return deduplicateSlugs(raw).map((page: DocPage): DocPage => ({ ...page, kind: inferKindOf(page) }));
}
