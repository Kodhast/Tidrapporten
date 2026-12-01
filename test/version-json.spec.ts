import { describe, expect, it } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import { versionJson } from '../vite.config.ts';

describe('the build’s version.json', () => {
	it('is emitted as an asset with the package version', () => {
		const emitted: { fileName?: string; source?: string }[] = [];
		const plugin = versionJson(pkg.version);
		const hook = plugin.generateBundle as (this: unknown) => void;
		hook.call({ emitFile: (file: { fileName?: string; source?: string }) => emitted.push(file) });
		expect(emitted).toHaveLength(1);
		expect(emitted[0]?.fileName).toBe('version.json');
		expect(JSON.parse(emitted[0]?.source ?? '')).toEqual({ version: pkg.version });
	});
});
