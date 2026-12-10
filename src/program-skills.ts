import { Option } from 'commander';
import type { Command } from 'commander';
import { skillsCreate, skillsEdit, skillsInstall, skillsList, skillsRemove, skillsShow } from './commands/skills.js';
import type { SkillsCreateOptions, SkillsEditOptions, SkillsInstallOptions, SkillsListOptions } from './commands/skills.js';
import type { CliContext, GlobalOptions } from './context.js';

const LEVELS: readonly string[] = ['company', 'area', 'team', 'person'];
const STATUSES: readonly string[] = ['active', 'disabled'];

function addInstallCommand(skills: Command, context: CliContext): void {
    skills
        .command('install')
        .description(
            'Grava as skills de produto no projeto; com login, sincroniza as skills ativas do Cérebro na sua pasta (~/.claude, ~/.cursor ou ~/.codex), nunca no projeto'
        )
        .option('--claude', 'em .claude/skills')
        .option('--cursor', 'em .cursor/skills')
        .option('--agents', 'em AGENTS.md e .nexo/skills (Codex e outros)')
        .option('--all', 'nos três')
        .option('-d, --dir <pasta>', 'pasta do projeto', '.')
        .action(async (_options: SkillsInstallOptions, command: Command) => {
            await skillsInstall(context, command.optsWithGlobals());
        });
}

function addReadCommands(skills: Command, context: CliContext): void {
    skills
        .command('list')
        .description('Lista as skills do Cérebro no seu alcance, ativas e desligadas')
        .addOption(new Option('--level <nível>', 'camada: company, area, team ou person').choices(LEVELS))
        .option('--scope <id>', 'id da área, do time ou da pessoa (veja `nexo brain index`)')
        .addOption(
            new Option('--status <situação>', 'situação: active (ativa) ou disabled (desligada); omitido traz ambas').choices(STATUSES)
        )
        .action(async (_options: SkillsListOptions, command: Command) => {
            await skillsList(context, command.optsWithGlobals());
        });
    skills
        .command('show')
        .description('Abre uma skill completa do Cérebro com o corpo e o histórico de versões')
        .argument('<skill>', 'id da skill (veja `nexo skills list`)')
        .action(async (skillId: string, _options: GlobalOptions, command: Command) => {
            await skillsShow(context, skillId, command.optsWithGlobals());
        });
}

function addCreateCommand(skills: Command, context: CliContext): void {
    skills
        .command('create')
        .description('Cria uma skill no Cérebro já ativa (versão 1)')
        .addOption(new Option('--level <nível>', 'camada: company, area, team ou person').choices(LEVELS))
        .option('--scope <id>', 'id da área ou do time (obrigatório em area e team; veja `nexo brain index`)')
        .option('--name <nome>', 'nome curto e único da skill na camada')
        .option('--description <texto>', 'uma linha explicando o que a skill é e quando usar')
        .option('--text <texto>', 'corpo do procedimento')
        .option('--text-file <arquivo>', 'corpo do procedimento de um arquivo, ou - para o stdin')
        .action(async (_options: SkillsCreateOptions, command: Command) => {
            await skillsCreate(context, command.optsWithGlobals());
        });
}

function addEditAndRemoveCommands(skills: Command, context: CliContext): void {
    skills
        .command('edit')
        .description('Edita uma skill do Cérebro e/ou liga/desliga via --status (com --expected-version opcional)')
        .argument('<skill>', 'id da skill')
        .option('--name <nome>', 'novo nome curto da skill')
        .option('--description <texto>', 'nova linha explicando quando usar')
        .option('--text <texto>', 'novo corpo do procedimento')
        .option('--text-file <arquivo>', 'novo corpo de um arquivo, ou - para o stdin')
        .addOption(new Option('--status <situação>', 'nova situação: active (ativa) ou disabled (desligada)').choices(STATUSES))
        .option('--expected-version <n>', 'versão esperada para controle de concorrência (opcional; veja `nexo skills show <id>`)')
        .action(async (skillId: string, _options: SkillsEditOptions, command: Command) => {
            await skillsEdit(context, skillId, command.optsWithGlobals());
        });
    skills
        .command('remove')
        .description('Remove uma skill do Cérebro')
        .argument('<skill>', 'id da skill')
        .action(async (skillId: string, _options: GlobalOptions, command: Command) => {
            await skillsRemove(context, skillId, command.optsWithGlobals());
        });
}

export function addSkillsCommands(program: Command, context: CliContext): void {
    const skills: Command = program
        .command('skills')
        .description('Skills do Cérebro (listar, abrir, criar, editar, ligar/desligar, remover) e instalação local para sua IA');
    addInstallCommand(skills, context);
    addReadCommands(skills, context);
    addCreateCommand(skills, context);
    addEditAndRemoveCommands(skills, context);
}
