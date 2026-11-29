import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default defineConfig(
	{ ignores: ['node_modules', 'dist'] },
	js.configs.recommended,
	tseslint.configs.recommended,
	reactHooks.configs['recommended-latest'],
);
