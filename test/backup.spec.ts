// The restore test in scripts/backup.sh runs in the drift project (decision 0028). With a made-up
// gcloud and curl on the PATH: it never deletes anything but its own database.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = path.resolve(import.meta.dirname, '../scripts/backup.sh');
let dir: string;

const command = (name: string, body: string) => {
	const file = path.join(dir, name);
	writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
	chmodSync(file, 0o755);
};

const run = (
	argument: string[],
	protection = 'DELETE_PROTECTION_ENABLED',
	answer = '{"integerValue": "3"}'
) => {
	command(
		'gcloud',
		`echo "$*" >> "${dir}/calls"
case "$*" in
  *"databases describe"*) echo ${protection} ;;
  *"backups list"*) echo projects/p/locations/l/backups/b1 ;;
  *"databases restore"*) echo projects/p/operations/o1 ;;
  *"operations describe"*) echo True ;;
  *"schedules list"*) echo DAILY ;;
  *print-access-token*) echo token ;;
esac`
	);
	command('curl', `echo '${answer}'`);
	const result = spawnSync('bash', [script, ...argument], {
		encoding: 'utf8',
		env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }
	});
	let calls: string[] = [];
	try {
		calls = readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n');
	} catch {
		// gcloud was never called.
	}
	return { ...result, calls };
};

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'tidrapporten-backup-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('backup.sh prova', () => {
	it('restores to a database of its own and deletes only that one', () => {
		const { status, stdout, calls } = run(['prova']);
		expect(status).toBe(0);
		expect(stdout).toContain('Antalen stämmer.');
		const restored = calls
			.find((call) => call.includes('databases restore'))
			?.match(/--destination-database=(\S+)/)?.[1];
		expect(restored).toMatch(/^aterstallning-prov-\d{14}$/);
		const deleted = calls.filter((call) => call.includes('databases delete'));
		expect(deleted).toEqual([expect.stringContaining(`--database=${restored} `)]);
	});

	it('fails when Google does not answer with a number, and still deletes its database', () => {
		const { status, stdout, stderr, calls } = run(['prova'], undefined, '{"error": {"code": 403}}');
		expect(status).toBe(1);
		expect(stdout).not.toContain('Antalen stämmer.');
		expect(stderr).toContain('inte godkänt');
		expect(calls.at(-1)).toContain('databases delete --database=aterstallning-prov-');
	});

	it.each(['DELETE_PROTECTION_DISABLED', ''])(
		"refuses while the app's database has the protection '%s'",
		(protection) => {
			const { status, stderr, calls } = run(['prova'], protection);
			expect(status).toBe(1);
			expect(stderr).toContain('saknar raderingsskydd');
			expect(calls.some((call) => /databases (restore|delete)/.test(call))).toBe(false);
		}
	);
});

describe('delete_restored', () => {
	it.each(['(default)', 'aterstallning-prov-', 'annan'])('refuses %s', (database) => {
		// The function on its own, with a gcloud that would show the call.
		const source = readFileSync(script, 'utf8');
		const body = source.slice(source.indexOf('delete_restored() {'), source.indexOf('\ncase "'));
		command('gcloud', `echo raderad`);
		expect(() =>
			execFileSync(
				'bash',
				[
					'-c',
					`prefix=aterstallning-prov-; project=p\n${body}\ndelete_restored "$1"`,
					'-',
					database
				],
				{
					encoding: 'utf8',
					stdio: 'pipe',
					env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }
				}
			)
		).toThrow('Vägrar radera');
	});
});

describe('backup.sh drift', () => {
	it('turns on point-in-time recovery and delete protection, and keeps the schedule', () => {
		const { status, calls } = run(['drift']);
		expect(status).toBe(0);
		expect(calls.some((call) => call.includes('schedules create'))).toBe(false);
		expect(calls.at(-1)).toContain('--enable-pitr --delete-protection');
	});
});

it.each([[[]], [['test']]])('refuses %j before calling gcloud', (argument) => {
	const { status, calls } = run(argument);
	expect(status).toBe(1);
	expect(calls).toEqual([]);
});

describe('aterstall.mjs', () => {
	it.each([[['f.json', 'u1']], [['f.json', 'u1', 'test']], [['f.json', '--drift']]])(
		'refuses %j',
		(argument) => {
			command('gcloud', `echo ropad >> "${dir}/calls"`);
			const result = spawnSync(
				process.execPath,
				[path.resolve(import.meta.dirname, '../scripts/aterstall.mjs'), ...argument],
				{ encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } }
			);
			expect(result.status).toBe(1);
			expect(result.stderr).toContain('--drift');
		}
	);
});
