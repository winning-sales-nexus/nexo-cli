import { createHash } from 'node:crypto';
import { DEFAULT_ENVIRONMENT } from '../config/environments.js';
import type { FetchFunction } from '../http/nexo-client.js';
import { bundledSkills, parseSkill } from './skill-files.js';
import type { Skill } from './skill-files.js';

const SKILLS_BASE_PATH: string = '/docs/skills';
const INDEX_PATH: string = `${SKILLS_BASE_PATH}/index.json`;
const TIMEOUT_MS: number = 5000;
const SKILL_NAME: RegExp = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function sha256Of(content: string): string {
    return createHash('sha256').update(content).digest('hex');
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface HashedEntry {
    readonly name: string;
    readonly file?: string;
    readonly sha256: string;
}

function isHashedEntry(value: unknown): value is HashedEntry {
    return isRecord(value) && typeof value.name === 'string' && typeof value.sha256 === 'string';
}

async function hashedIndex(fetchFn: FetchFunction, apiUrl: string = DEFAULT_ENVIRONMENT.apiUrl): Promise<readonly HashedEntry[] | null> {
    const response: Response = await fetchFn(`${apiUrl}${INDEX_PATH}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body: unknown = response.ok ? await response.json() : null;
    const skills: unknown = isRecord(body) ? body.skills : null;
    return Array.isArray(skills) && skills.length > 0 && skills.every(isHashedEntry) ? skills : null;
}

const SAFE_SKILL_FILE: RegExp = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;

function validFileOf(entry: HashedEntry): string | null {
    if (!SKILL_NAME.test(entry.name)) {
        return null;
    }
    const candidate: string = entry.file ?? `${entry.name}.md`;
    return SAFE_SKILL_FILE.test(candidate) && candidate === `${entry.name}.md` ? candidate : null;
}

async function downloadSkill(fetchFn: FetchFunction, apiUrl: string, entry: HashedEntry): Promise<Skill | null> {
    const file: string | null = validFileOf(entry);
    if (file === null) {
        return null;
    }
    const response: Response = await fetchFn(`${apiUrl}${SKILLS_BASE_PATH}/${file}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) {
        return null;
    }
    const raw: string = await response.text();
    if (sha256Of(raw) !== entry.sha256) {
        return null;
    }
    const skill: Skill = parseSkill(raw);
    return skill.name === entry.name && skill.description !== '' && skill.body !== '' ? skill : null;
}

/**
 * Baixa as skills de produto direto de `/docs/skills/index.json` + `/docs/skills/<file>`.
 * Devolve `null` em caso de falha de rede ou formato inesperado (para cair nas skills embutidas).
 */
export async function fetchLiveProductSkills(
    fetchFn: FetchFunction,
    apiUrl: string = DEFAULT_ENVIRONMENT.apiUrl
): Promise<readonly Skill[] | null> {
    try {
        const index: readonly HashedEntry[] | null = await hashedIndex(fetchFn, apiUrl);
        if (index === null) {
            return null;
        }
        const loaded: readonly (Skill | null)[] = await Promise.all(
            index.map((entry: HashedEntry) => downloadSkill(fetchFn, apiUrl, entry))
        );
        const skills: Skill[] = loaded.filter((skill: Skill | null): skill is Skill => skill !== null);
        return skills.length === index.length ? skills.sort((a: Skill, b: Skill) => a.name.localeCompare(b.name)) : null;
    } catch {
        return null;
    }
}

/**
 * The product skills that came with this CLI and no longer match the ones the Nexo serves, by the SHA-256 of each file in
 * `/docs/skills/index.json`. Null when it cannot tell (no network, answer in another format): the check never fails a command.
 */
export async function staleBundledSkills(
    fetchFn: FetchFunction,
    bundled: readonly Skill[] = bundledSkills()
): Promise<readonly string[] | null> {
    try {
        const index: readonly HashedEntry[] | null = await hashedIndex(fetchFn);
        const local: ReadonlyMap<string, string> = new Map(bundled.map((skill: Skill) => [skill.name, sha256Of(skill.content)]));
        return index === null
            ? null
            : index.filter((entry: HashedEntry) => local.get(entry.name) !== entry.sha256).map((entry: HashedEntry) => entry.name);
    } catch {
        return null;
    }
}

export function staleNotice(stale: readonly string[]): string {
    return `As skills de produto que vêm com esta CLI estão velhas (${stale.join(', ')}). Rode \`nexo skills install --online\` ou atualize a CLI (npm install -g @winning-sales/nexo@latest).`;
}
