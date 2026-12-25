import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import local from './eslint-rules/index.mjs';

/**
 * Comandos escritos à mão por arquivo (nexu-api#7030, CU4). `local`: os que não chamam ferramenta do catálogo (login,
 * perfis, docs, MCP) e o gerador. `legacy`: os que repetem uma ferramenta e saem; a conta só desce.
 */
const HAND_COMMANDS = {
    local: {
        'src/program.ts': 20,
        'src/program-catalog.ts': 6,
        'src/connect/decision-options.ts': 2
    },
    legacy: {
        'src/program-agents.ts': 10,
        // 10: `nexo apps delete` (nexu-api#7761), decisão do Lucas em 20/12/2026: o mesmo sim de `unpublish` (nome digitado ou `nexo connect confirmar`).
        'src/program-apps.ts': 10,
        'src/program-artifacts.ts': 5,
        'src/program-automations.ts': 15,
        'src/program-brain.ts': 10,
        'src/program-connect-access.ts': 16,
        'src/program-connect.ts': 36,
        'src/program-context.ts': 7,
        'src/program-crm.ts': 4,
        'src/program-dashboards.ts': 8,
        'src/program-documents.ts': 4,
        'src/program-erp.ts': 5,
        'src/program-skills.ts': 7,
        'src/program-templates.ts': 8
    }
};

export default tseslint.config(
    {
        ignores: [
            'dist/**',
            'node_modules/**',
            'src/generated/**',
            'assets/**',
            'eslint.config.mjs',
            'eslint-rules/**',
            'vitest.config.mts'
        ]
    },
    eslint.configs.recommended,
    ...tseslint.configs.strictTypeChecked,
    {
        languageOptions: {
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname
            }
        },
        plugins: { local },
        rules: {
            eqeqeq: ['error', 'always'],
            'no-console': 'error',
            'local/no-comments': 'error',
            'local/no-else': 'error',
            'local/no-search-in-loop': 'error',
            'local/no-nested-loops': 'error',
            'local/max-logic-lines': ['error', { max: 30 }],
            'local/no-hand-command': ['error', HAND_COMMANDS],
            'no-lonely-if': 'error',
            complexity: ['error', 10],
            'max-depth': ['error', 2],
            'max-params': ['error', 8],
            'max-lines-per-function': ['error', { max: 40, skipBlankLines: true }],
            '@typescript-eslint/no-extraneous-class': 'off',
            '@typescript-eslint/explicit-member-accessibility': ['error', { accessibility: 'explicit' }],
            '@typescript-eslint/explicit-function-return-type': ['error', { allowExpressions: true }],
            '@typescript-eslint/explicit-module-boundary-types': 'error',
            '@typescript-eslint/typedef': [
                'error',
                {
                    variableDeclaration: true,
                    variableDeclarationIgnoreFunction: true,
                    memberVariableDeclaration: true,
                    propertyDeclaration: true,
                    parameter: true
                }
            ],
            '@typescript-eslint/prefer-readonly': 'error',
            '@typescript-eslint/no-unused-vars': [
                'error',
                { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }
            ],
            '@typescript-eslint/no-import-type-side-effects': 'error',
            'no-restricted-syntax': [
                'error',
                {
                    selector: 'TSEnumDeclaration',
                    message: 'TS enums are forbidden — use `as const` objects or string unions (conventions skill).'
                },
                {
                    selector: 'ExportDefaultDeclaration',
                    message: 'Default exports are forbidden (conventions skill).'
                }
            ]
        }
    },
    {
        files: ['src/**/*.types.ts'],
        rules: { '@typescript-eslint/typedef': 'off' }
    },
    {
        files: ['src/**/*.spec.ts', 'test/**/*.ts'],
        rules: {
            'local/no-search-in-loop': 'off',
            'local/no-else': 'off',
            'max-lines-per-function': 'off',
            'local/max-logic-lines': 'off'
        }
    },
    {
        files: ['test/**/*.spec.ts'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    paths: ['fs', 'node:fs', 'fs/promises', 'node:fs/promises'].map((name) => ({
                        name,
                        importNames: ['mkdtemp', 'mkdtempSync'],
                        message: 'Use temporaryDirectory (test/support/temporary-directory.ts): a pasta some quando o spec termina.'
                    }))
                }
            ]
        }
    },
    prettier
);
