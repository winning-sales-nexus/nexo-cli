import { clientOf, printJson, printLine, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { usageError } from '../errors.js';
import type { ApiResponse, HttpMethod } from '../http/nexo-client.js';
import { confirmed } from '../input/confirm.js';

export type BrainLevel = 'company' | 'area' | 'team' | 'person';

export interface BrainOptions extends GlobalOptions {
    readonly scope?: string;
    readonly area?: string;
    readonly team?: string;
    readonly name?: string;
    readonly description?: string;
    readonly body?: string;
    readonly objective?: string;
    readonly moment?: string;
    readonly agentRole?: string;
    readonly always?: readonly string[];
    readonly never?: readonly string[];
    readonly example?: string;
    readonly addAlways?: readonly string[];
    readonly addNever?: readonly string[];
    readonly removeAlways?: readonly string[];
    readonly removeNever?: readonly string[];
    readonly updateAlways?: readonly string[];
    readonly updateNever?: readonly string[];
    readonly answer?: readonly string[];
    readonly confirmShrink?: boolean;
    readonly confirmReplace?: boolean;
    readonly yes?: boolean;
}

type ItemList = 'sempre' | 'nunca';

type ItemChange =
    | { readonly op: 'add'; readonly list: ItemList; readonly item: string }
    | { readonly op: 'update'; readonly list: ItemList; readonly item: string; readonly to: string }
    | { readonly op: 'remove'; readonly list: ItemList; readonly item: string };

interface Skill {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly status: string;
    readonly version: number;
    readonly moments?: readonly string[];
    readonly scopeId?: string;
    readonly level?: string;
}

/** What the Cérebro answers to a write: the skill saved, or the verdict of the door with nothing saved. */
interface SkillVerdict {
    readonly saved?: boolean;
    readonly verdict?: 'contradicts' | 'repeats' | 'held';
    readonly canReplace?: boolean;
    readonly note?: string;
    readonly heldId?: string;
    readonly contradictsBelow?: readonly { readonly kind: string; readonly level: string; readonly name: string }[];
}

interface SkillList {
    readonly skills: readonly Skill[];
    readonly momentsOffered?: readonly string[];
    readonly maxSkills?: number;
    readonly maxIndexChars?: number;
    readonly indexChars?: number;
}

interface Template {
    readonly id: string;
    readonly title: string;
    readonly moment: string;
    readonly available: boolean;
    readonly fields: readonly { readonly key: string; readonly label: string }[];
}

interface AreaList {
    readonly areas: readonly { readonly id: string; readonly name: string }[];
}

const PATHS: Readonly<Record<BrainLevel, string>> = {
    company: '/v1/brain/company-skills',
    area: '/v1/brain/area-skills',
    team: '/v1/brain/team-skills',
    person: '/v1/brain/person-skills'
};

const UPDATE_SEPARATOR: string = '=>';

async function call(
    context: CliContext,
    options: GlobalOptions,
    method: HttpMethod,
    path: string,
    extra: { readonly query?: Readonly<Record<string, string>>; readonly body?: unknown } = {}
): Promise<unknown> {
    const response: ApiResponse = await clientOf(context, sessionOf(context, options)).request({ method, path, ...extra });
    return response.body;
}

const ACCEPT_VERDICT: Readonly<Record<string, string>> = { acceptVerdict: 'true' };

function replaceOf(options: BrainOptions): { readonly confirmReplace?: true } {
    return options.confirmReplace === true ? { confirmReplace: true } : {};
}

/** Prints what a write came to: only a saved skill is told as done; otherwise the note of the Cérebro and the way out. */
function printWrite(context: CliContext, answer: Skill & SkillVerdict, done: string): void {
    if (answer.saved !== false) {
        printLine(context, done);
        printSkill(context, answer);
        for (const below of answer.contradictsBelow ?? []) {
            printLine(context, `Atenção: contradiz ${below.kind} de nível ${below.level}: ${below.name}.`);
        }
        return;
    }
    printLine(
        context,
        `${answer.verdict === 'held' ? 'Nada entrou em uso' : 'Nada foi gravado'}: ${answer.note ?? answer.verdict ?? 'o Cérebro segurou o texto'}`
    );
    const way: string | undefined = wayOut(answer);
    if (way !== undefined) {
        printLine(context, way);
    }
}

function wayOut(answer: SkillVerdict): string | undefined {
    if (answer.verdict === 'held') {
        return `Guardada fora de uso (${answer.heldId ?? ''}); entra sozinha quando o curador conferir.`;
    }
    return answer.verdict === 'contradicts' && answer.canReplace === true
        ? 'Para trocar a skill contradita (dá para desfazer), repita o mesmo comando com --confirm-replace.'
        : undefined;
}

async function write(
    context: CliContext,
    options: BrainOptions,
    method: HttpMethod,
    path: string,
    body: unknown
): Promise<Skill & SkillVerdict> {
    return (await call(context, options, method, path, { query: ACCEPT_VERDICT, body })) as Skill & SkillVerdict;
}

function levelOf(raw: string): BrainLevel {
    if (raw === 'company' || raw === 'area' || raw === 'team' || raw === 'person') {
        return raw;
    }
    throw usageError(`Nível "${raw}" não existe: use company (empresa), area, team (time) ou person (pessoal).`);
}

function skillPath(level: BrainLevel, skillId: string): string {
    return `${PATHS[level]}/${encodeURIComponent(skillId)}`;
}

function listOf(values: readonly string[] | undefined): readonly string[] {
    return values ?? [];
}

function updatesOf(list: ItemList, values: readonly string[] | undefined): readonly ItemChange[] {
    return listOf(values).map((value: string): ItemChange => {
        const at: number = value.indexOf(UPDATE_SEPARATOR);
        const item: string = at < 0 ? '' : value.slice(0, at).trim();
        const to: string = at < 0 ? '' : value.slice(at + UPDATE_SEPARATOR.length).trim();
        if (item === '' || to === '') {
            throw usageError(`Para atualizar um item, use "item atual ${UPDATE_SEPARATOR} item novo" (recebi "${value}").`);
        }
        return { op: 'update', list, item, to };
    });
}

function changesOf(options: BrainOptions): readonly ItemChange[] {
    const adds = (list: ItemList, values: readonly string[] | undefined): readonly ItemChange[] =>
        listOf(values).map((item: string): ItemChange => ({ op: 'add', list, item }));
    const removes = (list: ItemList, values: readonly string[] | undefined): readonly ItemChange[] =>
        listOf(values).map((item: string): ItemChange => ({ op: 'remove', list, item }));
    return [
        ...adds('sempre', options.addAlways),
        ...adds('nunca', options.addNever),
        ...updatesOf('sempre', options.updateAlways),
        ...updatesOf('nunca', options.updateNever),
        ...removes('sempre', options.removeAlways),
        ...removes('nunca', options.removeNever)
    ];
}

function required(value: string | undefined, flag: string): string {
    if (value === undefined || value.trim() === '') {
        throw usageError(`Falta ${flag}.`);
    }
    return value;
}

const AGENT_ROLE_MOMENT: string = 'attendance_agent_turn';

function agentRoleOf(value: string | undefined, moment: string | undefined): { readonly agentRole?: string } {
    if (value === undefined) {
        return {};
    }
    if (value !== 'sdr' && value !== 'cs') {
        throw usageError('--agent-role aceita sdr (o padrão) ou cs.');
    }
    if (moment !== AGENT_ROLE_MOMENT) {
        throw usageError(`--agent-role só vale com --moment ${AGENT_ROLE_MOMENT}.`);
    }
    return { agentRole: value };
}

function ideaOf(options: BrainOptions): Record<string, unknown> {
    const always: readonly string[] = listOf(options.always);
    const never: readonly string[] = listOf(options.never);
    return {
        ...(options.name === undefined ? {} : { name: options.name }),
        ...(options.description === undefined ? {} : { description: options.description }),
        ...(options.body === undefined ? {} : { body: options.body }),
        ...(options.objective === undefined ? {} : { objective: options.objective }),
        ...(options.moment === undefined ? {} : { moment: options.moment }),
        ...agentRoleOf(options.agentRole, options.moment),
        ...(always.length + never.length === 0 ? {} : { always, never }),
        ...(options.example === undefined ? {} : { example: options.example })
    };
}

function printSkill(context: CliContext, skill: Skill): void {
    printLine(context, `${skill.id}  ${skill.name}  [${skill.status}, versão ${String(skill.version)}]`);
    printLine(context, `  ${skill.description}`);
}

export async function brainAreas(context: CliContext, options: BrainOptions): Promise<void> {
    const list: AreaList = (await call(context, options, 'GET', '/v1/brain/areas')) as AreaList;
    if (options.json === true) {
        printJson(context, list);
        return;
    }
    for (const area of list.areas) {
        printLine(context, `${area.id}  ${area.name}`);
    }
}

export async function brainMoments(context: CliContext, options: BrainOptions): Promise<void> {
    const list: { readonly moments?: readonly string[] } = (await call(context, options, 'GET', '/v1/brain/skills/moments')) as {
        readonly moments?: readonly string[];
    };
    const moments: readonly string[] = list.moments ?? [];
    if (options.json === true) {
        printJson(context, { moments });
        return;
    }
    printLine(context, moments.length === 0 ? 'Nenhuma situação aceita skill nova por enquanto.' : moments.join('\n'));
}

export async function brainList(context: CliContext, rawLevel: string, options: BrainOptions): Promise<void> {
    const level: BrainLevel = levelOf(rawLevel);
    const query: Readonly<Record<string, string>> =
        options.scope === undefined || level === 'company' || level === 'person' ? {} : { scopeId: options.scope };
    const list: SkillList = (await call(context, options, 'GET', PATHS[level], { query })) as SkillList;
    if (options.json === true) {
        printJson(context, list);
        return;
    }
    if (list.skills.length === 0) {
        printLine(context, 'Nenhuma skill neste nível.');
    }
    for (const skill of list.skills) {
        printSkill(context, skill);
    }
    if (level === 'person' && list.maxSkills !== undefined) {
        printLine(context, `${String(list.skills.length)} de ${String(list.maxSkills)} skills pessoais.`);
    }
}

export async function brainCreate(context: CliContext, rawLevel: string, options: BrainOptions): Promise<void> {
    const level: BrainLevel = levelOf(rawLevel);
    const idea: Record<string, unknown> = ideaOf(options);
    const where: Record<string, unknown> =
        level === 'area'
            ? { areaId: required(options.area, '--area') }
            : level === 'team'
              ? { teamId: required(options.team, '--team') }
              : {};
    const skill: Skill & SkillVerdict = await write(context, options, 'POST', PATHS[level], { ...where, ...idea, ...replaceOf(options) });
    if (options.json === true) {
        printJson(context, skill);
        return;
    }
    printWrite(context, skill, 'Skill criada. Ela nasce em teste e já vale para o nível dela.');
}

export async function brainEdit(context: CliContext, rawLevel: string, skillId: string, options: BrainOptions): Promise<void> {
    const level: BrainLevel = levelOf(rawLevel);
    const changes: readonly ItemChange[] = changesOf(options);
    if (changes.length === 0) {
        throw usageError(
            'Nenhuma mudança: use --add-always, --add-never, --update-always, --update-never, --remove-always ou --remove-never.'
        );
    }
    const body: unknown = { changes, confirmShrink: options.confirmShrink === true, ...replaceOf(options) };
    const skill: Skill & SkillVerdict = await write(context, options, 'PUT', skillPath(level, skillId), body);
    if (options.json === true) {
        printJson(context, skill);
        return;
    }
    printWrite(context, skill, `Skill editada: versão ${String(skill.version)}.`);
}

export async function brainRemove(context: CliContext, rawLevel: string, skillId: string, options: BrainOptions): Promise<void> {
    const level: BrainLevel = levelOf(rawLevel);
    if (!(await confirmed(context, options.yes, `Apagar a skill ${skillId}?`))) {
        return;
    }
    await call(context, options, 'DELETE', skillPath(level, skillId));
    printLine(context, level === 'person' ? 'Skill apagada. Dá para restaurar em 30 dias, pelo app.' : 'Skill apagada.');
}

export async function brainTemplates(context: CliContext, options: BrainOptions): Promise<void> {
    const list: { readonly templates: readonly Template[] } = (await call(context, options, 'GET', `${PATHS.person}/templates`)) as {
        readonly templates: readonly Template[];
    };
    if (options.json === true) {
        printJson(context, list);
        return;
    }
    for (const template of list.templates) {
        const keys: string = template.fields.map((field) => `${field.key} (${field.label})`).join(', ');
        printLine(context, `${template.id}  ${template.title}  [${template.moment}${template.available ? '' : ', indisponível'}]`);
        printLine(context, `  campos: ${keys}`);
    }
}

function answersOf(values: readonly string[] | undefined): Record<string, string> {
    const answers: Record<string, string> = {};
    for (const value of listOf(values)) {
        const at: number = value.indexOf('=');
        const key: string = at < 0 ? '' : value.slice(0, at).trim();
        const text: string = at < 0 ? '' : value.slice(at + 1).trim();
        if (key === '' || text === '') {
            throw usageError(`Use --answer "campo=texto" (recebi "${value}").`);
        }
        answers[key] = text;
    }
    if (Object.keys(answers).length === 0) {
        throw usageError('Falta --answer "campo=texto" (um por campo do modelo; veja `nexo brain templates`).');
    }
    return answers;
}

export async function brainFromTemplate(context: CliContext, templateId: string, options: BrainOptions): Promise<void> {
    const body: unknown = { templateId, answers: answersOf(options.answer), ...replaceOf(options) };
    const skill: Skill & SkillVerdict = await write(context, options, 'POST', `${PATHS.person}/from-template`, body);
    if (options.json === true) {
        printJson(context, skill);
        return;
    }
    printWrite(context, skill, 'Skill pessoal criada a partir do modelo. Ela nasce em teste e já vale para você.');
}
