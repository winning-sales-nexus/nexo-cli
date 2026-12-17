import { CliError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { TokenSource } from '../auth/token-source.js';
import { USER_AGENT } from '../version.js';
import { NexoApiError, loginHintFor, missingScopeOf, problemOf } from './problem.js';
import type { Problem } from './problem.js';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiRequest {
    readonly method: HttpMethod;
    readonly path: string;
    readonly query?: Readonly<Record<string, string>>;
    readonly body?: unknown;
    readonly headers?: Readonly<Record<string, string>>;
    readonly responseType?: 'binary';
}

export interface ApiResponse {
    readonly status: number;
    readonly body: unknown;
    readonly etag?: string | null;
}

const NOT_MODIFIED: number = 304;

export type FetchFunction = (input: string, init: RequestInit) => Promise<Response>;

export function apiPath(raw: string): string {
    const trimmed: string = raw.replace(/^\/+/, '');
    return trimmed.startsWith('v1/') || trimmed === 'v1' ? `/${trimmed}` : `/v1/${trimmed}`;
}

async function bodyOf(response: Response): Promise<unknown> {
    const text: string = await response.text();
    if (text === '') {
        return null;
    }
    const type: string = response.headers.get('content-type') ?? '';
    if (!type.includes('json')) {
        return text;
    }
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return text;
    }
}

export class NexoClient {
    public constructor(
        private readonly apiUrl: string,
        private readonly tokens: TokenSource,
        private readonly fetchFn: FetchFunction = fetch
    ) {}

    public async request(request: ApiRequest): Promise<ApiResponse> {
        let response: Response = await this.send(request, await this.tokens.current());
        if (response.status === 401) {
            const renewed: string | null = await this.tokens.renewed();
            response = renewed === null ? response : await this.send(request, renewed);
        }
        const body: unknown =
            request.responseType === 'binary' && response.ok ? new Uint8Array(await response.arrayBuffer()) : await bodyOf(response);
        if (!response.ok && response.status !== NOT_MODIFIED) {
            const problem: Problem = problemOf(response.status, body);
            throw new NexoApiError(problem, await this.scopeHint(problem));
        }
        return { status: response.status, body, etag: response.headers.get('etag') };
    }

    /** On a scope refusal, reads the scopes the token has (best effort) to name the exact login command. */
    private async scopeHint(problem: Problem): Promise<string | null> {
        const missing: string | null = missingScopeOf(problem);
        if (missing === null) {
            return null;
        }
        let granted: readonly string[];
        try {
            const me: Response = await this.send({ method: 'GET', path: '/v1/me' }, await this.tokens.current());
            const body: unknown = me.ok ? await bodyOf(me) : null;
            const scopes: unknown = (body as { credential?: { scopes?: unknown } } | null)?.credential?.scopes;
            granted = Array.isArray(scopes) ? scopes.filter((scope: unknown): scope is string => typeof scope === 'string') : [];
        } catch {
            granted = [];
        }
        return loginHintFor(missing, granted);
    }

    private async send(request: ApiRequest, token: string): Promise<Response> {
        const url: URL = new URL(apiPath(request.path), this.apiUrl);
        for (const [key, value] of Object.entries(request.query ?? {})) {
            url.searchParams.append(key, value);
        }
        const isForm: boolean = request.body instanceof FormData;
        const payload: FormData | string | undefined =
            request.body === undefined ? undefined : isForm ? (request.body as FormData) : JSON.stringify(request.body);
        try {
            return await this.fetchFn(url.toString(), {
                method: request.method,
                headers: { ...this.headers(token, request.body !== undefined && !isForm), ...request.headers },
                ...(payload === undefined ? {} : { body: payload })
            });
        } catch (error: unknown) {
            const reason: string = error instanceof Error ? error.message : String(error);
            throw new CliError(`Não consegui falar com ${this.apiUrl}: ${reason}.`, EXIT_CODES.failure);
        }
    }

    private headers(token: string, hasBody: boolean): Record<string, string> {
        const headers: Record<string, string> = {
            authorization: `Bearer ${token}`,
            accept: 'application/json',
            'user-agent': USER_AGENT
        };
        if (hasBody) {
            headers['content-type'] = 'application/json';
        }
        return headers;
    }
}
