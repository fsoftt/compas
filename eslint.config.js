import js from '@eslint/js';
import ts from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';

export default ts.config(
  { ignores: ['dist', 'node_modules', 'playwright-report', 'test-results', 'app/dev-dist'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs['flat/recommended'],
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
  { files: ['**/*.svelte', '**/*.svelte.ts'], languageOptions: { parserOptions: { parser: ts.parser } } },
  { languageOptions: { globals: { __APP_VERSION__: 'readonly' } } },
  { rules: { 'svelte/no-navigation-without-resolve': 'off', 'svelte/require-each-key': 'off' } },
);
