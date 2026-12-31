import esbuild from 'esbuild';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const outdir = '.test-dist';

rmSync(outdir, { recursive: true, force: true });

const entryPoints = readdirSync('tests')
	.filter((file) => file.endsWith('.test.ts'))
	.map((file) => join('tests', file));

await esbuild.build({
	entryPoints,
	bundle: true,
	platform: 'node',
	format: 'cjs',
	target: 'es2021',
	outdir,
	alias: { obsidian: './tests/obsidian-stub.ts' },
	logLevel: 'silent',
});
