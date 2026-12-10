import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Interface } from 'node:readline';
import { Writable } from 'node:stream';
import type { Readable } from 'node:stream';
import { usageError } from '../errors.js';

export interface TextOption {
    readonly text?: string;
    readonly textFile?: string;
}

export async function readAll(stream: Readable): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer));
    }
    return Buffer.concat(chunks).toString('utf8');
}

/** Reads `--text` or `--text-file` (file path or `-` for stdin), refusing both together. */
export async function readTextOption(stdin: Readable, options: TextOption): Promise<string | undefined> {
    if (options.text !== undefined && options.textFile !== undefined) {
        throw usageError('Escolha --text ou --text-file, não os dois.');
    }
    if (options.textFile === undefined) {
        return options.text;
    }
    try {
        return await readAll(options.textFile === '-' ? stdin : createReadStream(options.textFile));
    } catch {
        throw usageError(`Não consegui ler ${options.textFile === '-' ? 'o stdin' : options.textFile}.`);
    }
}

export async function readSecret(input: Readable, output: Writable, question: string): Promise<string> {
    output.write(question);
    const muted: Writable = new Writable({
        write(_chunk: unknown, _encoding: BufferEncoding, done: () => void): void {
            done();
        }
    });
    const reader: Interface = createInterface({ input, output: muted, terminal: true });
    try {
        return await new Promise<string>((resolve: (answer: string) => void) => {
            reader.question('', resolve);
        });
    } finally {
        reader.close();
        output.write('\n');
    }
}
