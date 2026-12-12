import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { clientOf } from '../context.js';
import type { CliContext } from '../context.js';
import type { Session } from '../config/session.js';
import type { ApiResponse } from '../http/nexo-client.js';
import type { CatalogTool, LoadedManifest, ToolManifest } from './catalog.types.js';

const NOT_MODIFIED: number = 304;

interface CachedManifest {
    readonly apiUrl: string;
    readonly profile: string;
    readonly savedAt: string;
    readonly manifest: ToolManifest;
}

function isManifest(value: unknown): value is ToolManifest {
    const candidate: Partial<ToolManifest> | null = typeof value === 'object' && value !== null ? value : null;
    return typeof candidate?.version === 'string' && Array.isArray(candidate.tools);
}

/** O arquivo do manifesto em cache: um por perfil e por endereço da API, ao lado das credenciais. */
export function cacheFileOf(context: CliContext, session: Session): string {
    const key: string = createHash('sha256').update(`${session.profile}\n${session.apiUrl}`).digest('hex').slice(0, 16);
    return join(dirname(context.store.path), 'tools', `${key}.json`);
}

function readCache(file: string): ToolManifest | null {
    try {
        const cached: Partial<CachedManifest> = JSON.parse(readFileSync(file, 'utf8')) as Partial<CachedManifest>;
        return isManifest(cached.manifest) ? cached.manifest : null;
    } catch {
        return null;
    }
}

function writeCache(file: string, session: Session, manifest: ToolManifest): void {
    const cached: CachedManifest = { apiUrl: session.apiUrl, profile: session.profile, savedAt: new Date().toISOString(), manifest };
    try {
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        writeFileSync(file, `${JSON.stringify(cached)}\n`, { mode: 0o600 });
    } catch {
        return;
    }
}

function withTools(manifest: ToolManifest): ToolManifest {
    return { version: manifest.version, tools: manifest.tools.filter((tool: CatalogTool) => typeof tool.name === 'string') };
}

/**
 * O manifesto do `GET /v1/tools` para esta sessão. Sempre pergunta à API com `If-None-Match` (a lista muda com o alcance
 * do token); um 304 reaproveita o do disco. Sem rede, usa o do disco; sem nenhum dos dois, devolve o erro.
 */
export async function loadManifest(context: CliContext, session: Session): Promise<LoadedManifest> {
    const file: string = cacheFileOf(context, session);
    const cached: ToolManifest | null = readCache(file);
    let response: ApiResponse;
    try {
        response = await clientOf(context, session).request({
            method: 'GET',
            path: '/v1/tools',
            ...(cached === null ? {} : { headers: { 'if-none-match': `"${cached.version}"` } })
        });
    } catch (error: unknown) {
        if (cached === null) {
            throw error;
        }
        return { manifest: cached, source: 'stale_cache' };
    }
    if (response.status === NOT_MODIFIED && cached !== null) {
        return { manifest: cached, source: 'not_modified' };
    }
    if (!isManifest(response.body)) {
        throw new Error('A API respondeu /v1/tools num formato que esta versão da CLI não lê.');
    }
    const manifest: ToolManifest = withTools(response.body);
    writeCache(file, session, manifest);
    return { manifest, source: 'network' };
}
