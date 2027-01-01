import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { clientOf } from '../context.js';
import type { CliContext } from '../context.js';
import type { Session } from '../config/session.js';
import { CliError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { ApiResponse } from '../http/nexo-client.js';
import { NexoApiError } from '../http/problem.js';
import type { LoadedManifest, ToolManifest } from './catalog.types.js';
import { manifestOf } from './manifest-shape.js';

const NOT_MODIFIED: number = 304;
const AUTH_ERROR_STATUSES: ReadonlySet<number> = new Set([401, 403]);
const AUTH_EXIT_CODES: ReadonlySet<number> = new Set([EXIT_CODES.unauthenticated, EXIT_CODES.forbidden]);

function isAuthError(error: unknown): boolean {
    if (error instanceof NexoApiError && AUTH_ERROR_STATUSES.has(error.problem.status)) {
        return true;
    }
    return error instanceof CliError && AUTH_EXIT_CODES.has(error.exitCode);
}

interface CachedManifest {
    readonly apiUrl: string;
    readonly profile: string;
    readonly savedAt: string;
    readonly manifest: ToolManifest;
}

/** O arquivo do manifesto em cache: um por perfil e por endereço da API, ao lado das credenciais. */
export function cacheFileOf(context: CliContext, session: Session): string {
    const key: string = createHash('sha256').update(`${session.profile}\n${session.apiUrl}`).digest('hex').slice(0, 16);
    return join(dirname(context.store.path), 'tools', `${key}.json`);
}

/** O manifesto do disco, conferido ferramenta a ferramenta; `null` se o arquivo falta, não é JSON ou não tem a forma. */
export function readCache(file: string): ToolManifest | null {
    try {
        const cached: unknown = JSON.parse(readFileSync(file, 'utf8'));
        return typeof cached === 'object' && cached !== null ? manifestOf((cached as Partial<CachedManifest>).manifest) : null;
    } catch {
        return null;
    }
}

function writeCache(file: string, session: Session, manifest: ToolManifest): void {
    const cached: CachedManifest = { apiUrl: session.apiUrl, profile: session.profile, savedAt: new Date().toISOString(), manifest };
    try {
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        writeFileSync(file, `${JSON.stringify(cached)}\n`, { mode: 0o600 });
        chmodSync(file, 0o600);
    } catch {
        return;
    }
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
        if (cached === null || isAuthError(error)) {
            throw error;
        }
        return { manifest: cached, source: 'stale_cache' };
    }
    if (response.status === NOT_MODIFIED && cached !== null) {
        return { manifest: cached, source: 'not_modified' };
    }
    const manifest: ToolManifest | null = manifestOf(response.body);
    if (manifest === null) {
        throw new Error('A API respondeu /v1/tools num formato que esta versão da CLI não lê.');
    }
    writeCache(file, session, manifest);
    return { manifest, source: 'network' };
}
