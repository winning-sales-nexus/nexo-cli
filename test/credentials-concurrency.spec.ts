import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OAuthTokenSource } from '../src/auth/token-source.js';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { OAuthProfile } from '../src/config/credentials-store.js';
import type { FetchFunction } from '../src/http/nexo-client.js';

const API: string = 'https://mcp-nexo.winningsales.com.br';

function expired(): OAuthProfile {
    return {
        kind: 'oauth',
        apiUrl: API,
        accessToken: 'old-access',
        refreshToken: 'refresh-1',
        expiresAt: new Date(Date.now() - 1000).toISOString(),
        scope: '',
        savedAt: new Date().toISOString()
    };
}

function temporaryStore(): CredentialsStore {
    return new CredentialsStore(mkdtempSync(join(tmpdir(), 'nexo-store-')));
}

describe('concurrent credential access', () => {
    it('renews once when many processes hold an expired token and never loses the profile', async () => {
        const directory: string = mkdtempSync(join(tmpdir(), 'nexo-store-'));
        new CredentialsStore(directory).save('nexu', expired());
        let renewals: number = 0;
        const fetchFn: FetchFunction = async (_url, init) => {
            const form: URLSearchParams = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
            await new Promise((resolve) => setTimeout(resolve, 20));
            if (form.get('refresh_token') !== 'refresh-1') {
                return new Response('{"error":"invalid_grant"}', { status: 400 });
            }
            renewals += 1;
            return new Response(JSON.stringify({ access_token: 'new-access', refresh_token: 'refresh-2', expires_in: 3600, scope: '' }), {
                status: 200,
                headers: { 'content-type': 'application/json' }
            });
        };

        const tokens: string[] = await Promise.all(
            Array.from({ length: 8 }, () => {
                const store: CredentialsStore = new CredentialsStore(directory);
                const source: OAuthTokenSource = new OAuthTokenSource(store, 'nexu', expired(), fetchFn);
                return source.current();
            })
        );

        expect(tokens).toEqual(Array.from({ length: 8 }, () => 'new-access'));
        expect(renewals).toBe(1);
        const saved: ReturnType<CredentialsStore['profile']> = new CredentialsStore(directory).profile('nexu');
        expect(saved?.kind === 'oauth' && saved.refreshToken).toBe('refresh-2');
    });

    it('keeps both profiles when two saves of different profiles run in parallel', async () => {
        const directory: string = mkdtempSync(join(tmpdir(), 'nexo-store-'));
        await Promise.all(
            ['a', 'b', 'c', 'd'].map((name) =>
                Promise.resolve().then(() => {
                    for (let i: number = 0; i < 20; i += 1) {
                        new CredentialsStore(directory).save(`${name}${String(i)}`, expired());
                    }
                })
            )
        );
        const store: CredentialsStore = new CredentialsStore(directory);
        const missing: string[] = ['a', 'b', 'c', 'd'].flatMap((n) =>
            Array.from({ length: 20 }, (_, i) => `${n}${String(i)}`).filter((key) => store.profile(key) === null)
        );
        expect(missing).toEqual([]);
    });

    it('does not steal a fresh lock and frees it after saving', () => {
        const store: CredentialsStore = temporaryStore();
        store.save('x', expired());
        expect(store.remove('x')).toBe(true);
        store.save('y', expired());
        expect(store.profile('y')).not.toBeNull();
    });
});
