import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	isThisRepo,
	linkedIssues,
	planProblem,
	prFromCommand
} from '../.claude/hooks/plan-approved.mjs';

const labels =
	(byIssue: Record<number, string[]>) =>
	async (issue: number): Promise<string[]> =>
		byIssue[issue] ?? [];

describe('linkedIssues', () => {
	it('finds issues closed with a closing keyword, with or without a colon', () => {
		expect(linkedIssues('Closes #12\nFixes: #3. Resolved #12')).toEqual([12, 3]);
	});

	it('ignores issues that are only referenced', () => {
		expect(linkedIssues('Closes #19\nRefs #8')).toEqual([19]);
	});

	it('ignores bare issue numbers', () => {
		expect(linkedIssues('Se #12 och PR #13')).toEqual([]);
	});
});

describe('planProblem', () => {
	it('allows a PR whose issue has an approved plan', async () => {
		expect(await planProblem('Closes #7', labels({ 7: ['plan-godkänd'] }))).toBeNull();
	});

	it('blocks a PR whose issue has no approved plan', async () => {
		expect(await planProblem('Closes #7', labels({ 7: ['bugg'] }))).toContain('#7');
	});

	it('blocks when any linked issue lacks an approved plan', async () => {
		const problem = await planProblem('Closes #7\nCloses #8', labels({ 7: ['plan-godkänd'] }));
		expect(problem).toContain('#8');
		expect(problem).not.toContain('#7');
	});

	it('blocks a PR that links no issue', async () => {
		expect(await planProblem('Liten fix', labels({}))).toContain('Closes #N');
		expect(await planProblem(undefined, labels({}))).toContain('Closes #N');
	});

	it('allows a PR where the owner waived the plan', async () => {
		expect(await planProblem('Utan plan: "kör bara" (ägaren 12:00)', labels({}))).toBeNull();
	});

	it('does not count an empty waiver', async () => {
		expect(await planProblem('Utan plan:', labels({}))).not.toBeNull();
	});

	it('allows a small change that says why', async () => {
		expect(await planProblem('Liten ändring: stavfel i en knapptext', labels({}))).toBeNull();
	});

	it('does not count a small change without a reason', async () => {
		expect(await planProblem('Liten ändring:', labels({}))).not.toBeNull();
		expect(await planProblem('Det här är en liten ändring: x', labels({}))).not.toBeNull();
	});
});

describe('isThisRepo', () => {
	it('checks a PR for this repo or one without owner and repo', () => {
		expect(isThisRepo({ owner: 'Kodhast', repo: 'Tidrapporten' })).toBe(true);
		expect(isThisRepo({ owner: 'kodhast', repo: 'tidrapporten' })).toBe(true);
		expect(isThisRepo(undefined)).toBe(true);
	});

	it('leaves a PR for another repo to that repo', () => {
		expect(isThisRepo({ owner: 'Kodhast', repo: 'VeckansMat' })).toBe(false);
	});
});

describe('prFromCommand', () => {
	const repo = 'Kodhast/Tidrapporten';
	const create = `gh api repos/${repo}/pulls -f title=x -f head=y -f base=main`;
	const problem = async (command: string, cwd?: string) => {
		const pr = prFromCommand(command, repo, cwd);
		return pr && { problem: await planProblem(pr.text, labels({})), complete: pr.complete };
	};

	it('ignores commands that do not create a PR here', () => {
		for (const command of [
			undefined,
			'git status',
			`gh api repos/${repo}/pulls`,
			`gh api "repos/${repo}/pulls?state=open"`,
			`gh api -X GET repos/${repo}/pulls -f state=open`,
			`gh api -X PATCH repos/${repo}/pulls/7 -f body=x`,
			`gh api repos/${repo}/pulls/7/comments -f body=x`,
			'gh api repos/Kodhast/other/pulls -f title=x',
			`gh api repos/${repo}/pulls --jq '.[].number' | cut -f 1`,
			`gh api repos/${repo}/pulls | grep -F "docs"`,
			`gh api repos/${repo}/pulls > a.json && rm -f a.json`,
			`gh api repos/${repo}/pulls\necho -f`
		]) {
			expect(prFromCommand(command, repo), command).toBeNull();
		}
	});

	it('reads an inline body', async () => {
		expect((await problem(`${create} -f body="Bara text"`))?.problem).toContain('Closes #N');
		expect((await problem(`${create} -f body="Liten ändring: stavfel"`))?.problem).toBeNull();
		expect(
			(
				await problem(
					`cd x && gh api --method POST /repos/${repo}/pulls -f body='Hej\n\nLiten ändring: y'`
				)
			)?.problem
		).toBeNull();
	});

	it('reads a body file, also through a variable, and JSON input', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'plan-'));
		writeFileSync(join(dir, 'good.md'), 'Rubrik\n\nLiten ändring: stavfel\n');
		writeFileSync(join(dir, 'bad.md'), 'Del 2 av #169\n');
		writeFileSync(join(dir, 'pr.json'), JSON.stringify({ body: 'A\nLiten ändring: stavfel' }));
		expect((await problem(`${create} -F body=@good.md`, dir))?.problem).toBeNull();
		expect((await problem(`S=${dir}; ${create} -F body=@$S/good.md`))?.problem).toBeNull();
		expect((await problem(`${create} -f body="$(cat ${dir}/good.md)"`))?.problem).toBeNull();
		expect((await problem(`gh api repos/${repo}/pulls --input pr.json`, dir))?.problem).toBeNull();
		expect(await problem(`${create} -F body=@bad.md`, dir)).toMatchObject({
			problem: expect.stringContaining('Closes #N'),
			complete: true
		});
	});

	it('reads a heredoc instead of the old file it replaces', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'plan-'));
		writeFileSync(join(dir, 'b.md'), 'Liten ändring: gammal text\n');
		const heredoc = (line: string) => `cat > b.md <<'E'\n${line}\nE\n${create} -F body=@b.md`;
		expect((await problem(heredoc('Liten ändring: ny'), dir))?.problem).toBeNull();
		expect((await problem(heredoc('Ny text'), dir))?.problem).toContain('Closes #N');
	});

	it('recognises flags written together and a call over several lines', () => {
		expect(prFromCommand(`gh api repos/${repo}/pulls -ftitle=t -fbody=x`, repo)).not.toBeNull();
		expect(prFromCommand(`gh api repos/${repo}/pulls \\\n  -f title=t`, repo)).not.toBeNull();
	});

	it.each([
		['a missing file', `${create} -F body=@/finns/inte.md`],
		['a variable', `BODY="Liten ändring: x"; ${create} -f body="$BODY"`],
		['a variable inside the text', `${create} -f body="Hej $TEXT"`],
		['an ANSI-C string', `${create} -f body=$'Liten ändring: x\\n'`],
		['a pipe', `jq -n --rawfile body b.md '{$body}' | gh api repos/${repo}/pulls --input -`],
		[
			'a variable after a heredoc for something else',
			`git commit -F - <<'E'\nfix: y\nE\nBODY="Liten ändring: x"; ${create} -f body="$BODY"`
		],
		[
			'a pipe after a heredoc',
			`python3 - <<'E' | gh api repos/${repo}/pulls --input -\nprint("x")\nE`
		],
		['backticks', `${create} -f body="\`cat b.md\`"`],
		['process substitution', `gh api repos/${repo}/pulls --input <(jq -n .)`],
		['a file another program writes', `jq -n . > p.json; gh api repos/${repo}/pulls --input p.json`]
	])('says that the text is not complete with %s', async (_, command) => {
		expect((await problem(command))?.complete).toBe(false);
	});

	it('reads a heredoc on standard input', async () => {
		const json = `gh api repos/${repo}/pulls --input - <<'E'\n{"body": "Bara text"}\nE`;
		expect(await problem(json)).toMatchObject({
			problem: expect.stringContaining('Closes #N'),
			complete: true
		});
	});

	it('knows the whole text of an inline body and a heredoc', async () => {
		expect((await problem(`${create} -f body="Bara text"`))?.complete).toBe(true);
		const heredoc = `${create} -f body="$(cat <<'E'\nBara text\nE\n)"`;
		expect(await problem(heredoc)).toMatchObject({
			problem: expect.stringContaining('Closes #N'),
			complete: true
		});
	});
});
