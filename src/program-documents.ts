import { Option } from 'commander';
import type { Command } from 'commander';
import { templatesAdd, templatesDownload, templatesList } from './commands/document-templates.js';
import type { TemplateOptions } from './commands/document-templates.js';
import type { CliContext } from './context.js';
import { DEFAULT_TIMEOUT_SECONDS } from './documents/journey-api.js';
import { DOCUMENT_AGENTS } from './documents/journey.types.js';

function agentOption(): Option {
    return new Option('--agent <agente>', 'proposal (Proposta) ou contract (Contrato)').choices([...DOCUMENT_AGENTS]);
}

function timeoutOption(): Option {
    return new Option('--timeout <segundos>', 'quanto esperar até desistir').default(DEFAULT_TIMEOUT_SECONDS);
}

function addTemplateCommands(documents: Command, context: CliContext): void {
    const templates: Command = documents
        .command('templates')
        .description('Os modelos de proposta ou de contrato que você pode usar')
        .addOption(agentOption())
        .action(async (_options: TemplateOptions, command: Command) => {
            await templatesList(context, command.optsWithGlobals());
        });
    templates
        .command('add')
        .description('Envia outro modelo (proposta: PDF, PPTX, DOCX ou HTML; contrato: DOCX, PDF ou HTML) e espera o Nexo ler')
        .argument('<arquivo>', 'o arquivo do modelo, até 15 MB (PDF: até 4 MB e 30 páginas)')
        .addOption(agentOption())
        .option('--no-wait', 'não espera a leitura do modelo')
        .addOption(timeoutOption())
        .action(async (path: string, _options: TemplateOptions, command: Command) => {
            await templatesAdd(context, path, command.optsWithGlobals());
        });
    templates
        .command('download')
        .description('Baixa o arquivo de origem de um modelo')
        .argument('<modelo>', 'id do modelo (veja `nexo documents templates`)')
        .addOption(agentOption())
        .option('-o, --output <arquivo>', 'onde gravar (padrão: o nome do arquivo, na pasta atual)')
        .action(async (templateId: string, _options: TemplateOptions, command: Command) => {
            await templatesDownload(context, templateId, command.optsWithGlobals());
        });
}

export function addDocumentCommands(program: Command, context: CliContext): void {
    const documents: Command = program.command('documents').alias('documentos').description('Os modelos de proposta e de contrato');
    addTemplateCommands(documents, context);
}
