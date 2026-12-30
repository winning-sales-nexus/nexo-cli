import type { Command } from 'commander';
import { appsCreate, appsDelete, appsGet, appsList, appsOpen, appsPublish, appsPush, appsUnpublish, appsUpdate } from './commands/apps.js';
import type { AppOptions } from './commands/apps.js';
import { legacyApproval } from './connect/legacy-approval.js';
import type { CliContext } from './context.js';

const APP_ARGUMENT: readonly [string, string] = ['<app>', 'o endereço do app (o que vem depois de /apps/) ou o id'];

function accessOptions(command: Command): Command {
    return command
        .option('--profiles <ids>', 'perfis que abrem o app, ids separados por vírgula ("" tira todos)')
        .option('--teams <ids>', 'equipes que abrem o app, ids separados por vírgula ("" tira todas)')
        .option('--users <ids>', 'usuários que abrem o app, ids separados por vírgula ("" tira todos)');
}

function addReadCommands(apps: Command, context: CliContext): void {
    apps.command('list')
        .description('Os Nexo Apps da empresa, com a versão publicada, a mais nova e o link')
        .action(async (_options: AppOptions, command: Command) => {
            await appsList(context, command.optsWithGlobals());
        });
    apps.command('get')
        .description('Um app: estado, acesso e versões; --out grava o HTML e --out-dir grava HTML, manifesto e backend numa pasta')
        .argument(...APP_ARGUMENT)
        .option('--seq <n>', 'uma versão específica (padrão: a mais nova)')
        .option('--out <arquivo>', 'grava o HTML da versão no arquivo (- para o stdout)')
        .option('--out-dir <pasta>', 'grava app.html, manifest.json e backend.ts (quando houver) na pasta')
        .action(async (ref: string, _options: AppOptions, command: Command) => {
            await appsGet(context, ref, command.optsWithGlobals());
        });
    apps.command('open')
        .description('Abre o app publicado ou, com --preview, a prévia para quem edita')
        .option('--preview', 'abre a prévia mais nova sem publicar')
        .option('--seq <n>', 'abre a prévia de uma versão específica')
        .argument(...APP_ARGUMENT)
        .option('--no-browser', 'só mostra o link, sem abrir o navegador')
        .action(async (ref: string, _options: AppOptions, command: Command) => {
            await appsOpen(context, ref, command.optsWithGlobals());
        });
}

function addWriteCommands(apps: Command, context: CliContext): void {
    accessOptions(
        apps
            .command('create')
            .description('Cria um app, fora do ar até publicar; a primeira versão já tem prévia')
            .argument('<endereço>', 'o endereço do app em /apps/<endereço>: letras minúsculas, números e hífens')
            .option('--name <nome>', 'o nome do app')
            .option('--description <texto>', 'a descrição do app')
            .option('--icon <arquivo.png>', 'o ícone: um PNG de 128 px de lado ou mais, até 512 KB (512 px fica nítido no atalho)')
            .option('--file <arquivo>', 'o HTML da primeira versão (- para o stdin)')
            .option('-m, --summary <texto>', 'o que esta versão traz')
    ).action(async (slug: string, _options: AppOptions, command: Command) => {
        await appsCreate(context, slug, command.optsWithGlobals());
    });
    accessOptions(
        apps
            .command('update')
            .description(
                'Muda o nome, a descrição, o endereço, o ícone ou quem abre o app (perfis, equipes, usuários); a lista que vier troca a atual. Com o app no ar, uma pessoa confirma'
            )
            .argument(...APP_ARGUMENT)
            .option('--name <nome>', 'o nome novo')
            .option('--description <texto>', 'a descrição nova ("" tira)')
            .option('--slug <endereço>', 'o endereço novo em /apps/<endereço>; o link antigo para de abrir')
            .option('--icon <arquivo.png>', 'o ícone novo: um PNG de 128 px de lado ou mais, até 512 KB ("" tira)')
    ).action(async (ref: string, _options: AppOptions, command: Command) => {
        await appsUpdate(context, ref, command.optsWithGlobals());
    });
}

function addPublishCommands(apps: Command, context: CliContext): void {
    apps.command('push')
        .description('Grava HTML (até 512 KB), backend (--manifest e --code) ou retoma uma versão com --restore-seq, sem publicar')
        .argument(...APP_ARGUMENT)
        .argument('[arquivo]', 'o arquivo HTML (- para o stdin)')
        .option('--manifest <arquivo.json>', 'o manifesto JSON do backend do app (use junto com --code)')
        .option('--code <arquivo.ts>', 'o código TypeScript do backend do app (use junto com --manifest)')
        .option('--restore-seq <n>', 'retoma o HTML e o backend dessa versão como novo rascunho, sem arquivo')
        .option('--base-seq <n>', 'a versão que você leu; se alguém gravou outra depois, o Nexo recusa (padrão: a mais nova agora)')
        .option('-m, --summary <texto>', 'o que esta versão muda')
        .action(async (ref: string, file: string | undefined, _options: AppOptions, command: Command) => {
            await appsPush(context, ref, file, command.optsWithGlobals());
        });
    apps.command('publish')
        .description('Põe uma versão no ar para quem tem acesso: mostra o que muda e publica depois do sim de uma pessoa')
        .argument(...APP_ARGUMENT)
        .option('--seq <n>', 'a versão a publicar (padrão: a mais nova)')
        .addOption(legacyApproval('--confirm <token>'))
        .addOption(legacyApproval('-y, --yes'))
        .action(async (ref: string, _options: AppOptions, command: Command) => {
            await appsPublish(context, ref, command.optsWithGlobals());
        });
    apps.command('unpublish')
        .description('Tira o app do ar (as versões ficam guardadas); mostra o que muda e aplica depois do sim de uma pessoa')
        .argument(...APP_ARGUMENT)
        .addOption(legacyApproval('--confirm'))
        .addOption(legacyApproval('-y, --yes'))
        .action(async (ref: string, _options: AppOptions, command: Command) => {
            await appsUnpublish(context, ref, command.optsWithGlobals());
        });
}

function addDeleteCommand(apps: Command, context: CliContext): void {
    apps.command('delete')
        .description('Apaga para sempre um app fora do ar, com as versões e o ícone; mostra o que muda e apaga depois do sim de uma pessoa')
        .argument(...APP_ARGUMENT)
        .action(async (ref: string, _options: AppOptions, command: Command) => {
            await appsDelete(context, ref, command.optsWithGlobals());
        });
}

export function addAppCommands(program: Command, context: CliContext): void {
    const apps: Command = program
        .command('apps')
        .description('Os Nexo Apps: páginas HTML da empresa em /apps/<endereço>, atrás do login do Nexo, com dados pelo Nexo Connect');
    addReadCommands(apps, context);
    addWriteCommands(apps, context);
    addPublishCommands(apps, context);
    addDeleteCommand(apps, context);
}
