import { Option } from 'commander';
import type { Command } from 'commander';
import { skillsCreate, skillsEdit, skillsInstall, skillsList, skillsRemove, skillsShow } from './commands/skills.js';
import type {
    SkillsCreateOptions,
    SkillsEditOptions,
    SkillsInstallOptions,
    SkillsListOptions,
    SkillsShowOptions
} from './commands/skills.js';
import type { CliContext, GlobalOptions } from './context.js';

const SCOPES: readonly string[] = ['company', 'personal'];
const STATUSES: readonly string[] = ['active', 'disabled'];

function addInstallCommand(skills: Command, context: CliContext): void {
    skills
        .command('install')
        .description(
            'Grava as skills de produto no projeto; com login, sincroniza as skills ativas da empresa e pessoais na sua pasta (~/.claude, ~/.cursor ou ~/.codex), nunca no projeto'
        )
        .option('--claude', 'em .claude/skills')
        .option('--cursor', 'em .cursor/skills')
        .option('--agents', 'em AGENTS.md e .nexo/skills (Codex e outros)')
        .option('--all', 'nos três')
        .option('--online', 'baixa a versão mais recente das skills de produto direto da API (/docs/skills/)')
        .option('-d, --dir <pasta>', 'pasta do projeto', '.')
        .action(async (_options: SkillsInstallOptions, command: Command) => {
            await skillsInstall(context, command.optsWithGlobals());
        });
}

function addReadCommands(skills: Command, context: CliContext): void {
    skills
        .command('list')
        .description('Lista as Agent Skills disponíveis (empresa e pessoais), ativas e desligadas')
        .addOption(new Option('--scope <escopo>', 'escopo: company (empresa) ou personal (pessoal)').choices(SCOPES))
        .addOption(
            new Option('--status <situação>', 'situação: active (ativa) ou disabled (desligada); omitido traz ambas').choices(STATUSES)
        )
        .option('--included', 'inclui também as skills nativas do Nexo')
        .action(async (_options: SkillsListOptions, command: Command) => {
            await skillsList(context, command.optsWithGlobals());
        });
    skills
        .command('show')
        .description('Abre uma skill completa com instruções, arquivos e histórico de versões, ou exporta em .zip')
        .argument('<skill>', 'id da skill (veja `nexo skills list`)')
        .option('--version <n>', 'lê ou exporta uma versão específica')
        .option('--export <arquivo>', 'baixa o pacote portável .zip para o caminho indicado')
        .action(async (skillId: string, _options: SkillsShowOptions, command: Command) => {
            await skillsShow(context, skillId, command.optsWithGlobals());
        });
}

function addCreateCommand(skills: Command, context: CliContext): void {
    skills
        .command('create')
        .description('Cria uma Agent Skill já ativa (versão 1) por Markdown ou arquivo .skill/.zip/.md')
        .addOption(new Option('--scope <escopo>', 'escopo: company (empresa) ou personal (pessoal)').choices(SCOPES))
        .option('--name <slug>', 'identificador único da skill no escopo (ex.: analise-proposta)')
        .option('--title <título>', 'título legível exibido na tela (opcional; padrão: igual ao slug)')
        .option('--description <texto>', 'uma linha explicando o que a skill faz e quando usar')
        .option('--text <texto>', 'corpo de instruções em Markdown')
        .option('--text-file <arquivo>', 'corpo em Markdown de um arquivo, ou - para o stdin')
        .option('--file <pacote>', 'envia um arquivo .skill, .zip ou .md pronto (com scripts e referências)')
        .action(async (_options: SkillsCreateOptions, command: Command) => {
            await skillsCreate(context, command.optsWithGlobals());
        });
}

function addEditAndRemoveCommands(skills: Command, context: CliContext): void {
    skills
        .command('edit')
        .description('Edita uma skill, envia nova versão (.skill/.zip/.md), restaura versão anterior ou liga/desliga')
        .argument('<skill>', 'id da skill')
        .option('--title <título>', 'novo título legível da skill')
        .option('--description <texto>', 'nova linha explicando quando usar')
        .option('--text <texto>', 'novo corpo em Markdown (preserva scripts e referências)')
        .option('--text-file <arquivo>', 'novo corpo de um arquivo, ou - para o stdin')
        .option('--file <pacote>', 'publica nova versão a partir de um arquivo .skill, .zip ou .md')
        .option('--restore <versão>', 'restaura uma versão anterior como a versão atual')
        .addOption(new Option('--status <situação>', 'nova situação: active (ativa) ou disabled (desligada)').choices(STATUSES))
        .option('--expected-version <n>', 'versão esperada para controle de concorrência (opcional; veja `nexo skills show <id>`)')
        .action(async (skillId: string, _options: SkillsEditOptions, command: Command) => {
            await skillsEdit(context, skillId, command.optsWithGlobals());
        });
    skills
        .command('remove')
        .description('Remove uma Agent Skill')
        .argument('<skill>', 'id da skill')
        .action(async (skillId: string, _options: GlobalOptions, command: Command) => {
            await skillsRemove(context, skillId, command.optsWithGlobals());
        });
}

export function addSkillsCommands(program: Command, context: CliContext): void {
    const skills: Command = program
        .command('skills')
        .description('Agent Skills (listar, abrir, exportar, criar, enviar pacote, editar, restaurar, remover e instalar para sua IA)');
    addInstallCommand(skills, context);
    addReadCommands(skills, context);
    addCreateCommand(skills, context);
    addEditAndRemoveCommands(skills, context);
}
