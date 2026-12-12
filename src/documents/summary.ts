import type { TemplateChoice } from './journey.types.js';

export function templateRow(template: TemplateChoice): string {
    const support: string = template.contractType ?? (template.sectionCount === null ? '' : `${String(template.sectionCount)} seções`);
    const marks: string = [
        template.isDefault ? 'padrão' : '',
        template.ownUpload ? 'só seu' : '',
        support,
        `usado ${String(template.timesUsed)} vez(es)`
    ]
        .filter((mark: string) => mark !== '')
        .join(', ');
    return `${template.id}  ${template.format.toUpperCase().padEnd(5)} ${template.name}  (${marks})`;
}
