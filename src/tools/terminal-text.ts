/* eslint-disable no-control-regex -- o ponto do arquivo é achar caracteres de controle */
const OSC: RegExp = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g;
const CSI: RegExp = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const ESCAPE: RegExp = /\u001b[@-_]?/g;
const CONTROL: RegExp = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/**
 * O texto que veio da API (resultado, título, descrição, link) sem as sequências de escape do terminal (ANSI, OSC) nem
 * caracteres de controle: um texto de terceiro não muda o título da janela, a cor nem o que a pessoa vê.
 */
export function terminalSafe(text: string): string {
    return text.replace(OSC, '').replace(CSI, '').replace(ESCAPE, '').replace(CONTROL, '');
}
