// Rules that find mistakes. How the code looks is not checked.
import js from '@eslint/js';
import html from 'eslint-plugin-html';
import globals from 'globals';

const mistakes = {
  'array-callback-return': 'error',
  'no-constructor-return': 'error',
  'no-duplicate-imports': 'error',
  'no-empty': ['error', {allowEmptyCatch: true}],
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
  'no-script-url': 'error',
  'no-self-compare': 'error',
  'no-template-curly-in-string': 'error',
  'no-throw-literal': 'error',
  'no-unreachable-loop': 'error',
  'no-unused-vars': ['error', {varsIgnorePattern: '^_', argsIgnorePattern: '^_'}],
};

export default [
  {ignores: ['**/build/**', '**/.gradle/**', '**/.kotlin/**', 'test-results/**', 'playwright-report/**', 'player.js']},
  {linterOptions: {reportUnusedDisableDirectives: 'error'}},
  js.configs.recommended,
  {rules: mistakes},
  {
    files: ['index.html'],
    plugins: {html},
    // Phone and claude are put there by the app around the page.
    languageOptions: {sourceType: 'script', globals: {...globals.browser, Phone: 'readonly', claude: 'readonly'}},
  },
  {
    // The functions given to page.evaluate run in the browser.
    files: ['**/*.js'],
    languageOptions: {globals: {...globals.node, ...globals.browser}},
  },
];
