#!/usr/bin/env node
// Blocks a pull request whose issue has no approved plan (docs/beslut/0011).
// Two entry points share the same check:
// - PreToolUse hook on the ways a PR is created, the GitHub tool and `gh api` in Bash:
//   exit code 2 blocks the call and hands stderr back to Claude. If GitHub cannot be
//   reached, or the PR text cannot be read from the command, the PR is let through with
//   a warning, since the CI check decides anyway.
// - `node plan-approved.mjs --ci` in .github/workflows/plan.yml: reads the PR
//   from the Actions event and fails the job.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const APPROVED_LABEL = 'plan-godkänd';
const REPO = process.env.GITHUB_REPOSITORY ?? 'Kodhast/Tidrapporten';

/** Issue numbers the PR text closes with Closes/Fixes/Resolves #N (a colon after the keyword is allowed). */
export function linkedIssues(body) {
	const matches = (body ?? '').matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(\d+)/gi);
	return [...new Set([...matches].map((match) => Number(match[1])))];
}

/** Returns why the PR is not allowed, or null when it is. */
export async function planProblem(body, getLabels) {
	// The owner can waive the plan for a single change; the line keeps their words visible in the PR.
	if (/^Utan plan: \S/m.test(body ?? '')) return null;
	// A small change needs no plan (beslut 0011); the line makes Claude's judgement visible in the PR.
	if (/^Liten ändring: \S/m.test(body ?? '')) return null;

	const issues = linkedIssues(body);
	if (issues.length === 0) {
		return 'PR-texten länkar inget issue (Closes #N). En större ändring kräver ett issue med plan som ägaren godkänt; en liten skriver raden "Liten ändring: <varför>" (beslut 0011).';
	}
	const missing = [];
	for (const issue of issues) {
		if (!(await getLabels(issue)).includes(APPROVED_LABEL)) missing.push(`#${issue}`);
	}
	if (missing.length === 0) return null;
	return (
		`Planen i ${missing.join(', ')} är inte godkänd (etiketten ${APPROVED_LABEL} saknas). ` +
		'Visa planen för ägaren och vänta på ett ok innan PR:en skapas.'
	);
}

/** Reads the labels of an issue in `repo` (owner/name). */
const githubLabels = (repo) => async (issue) => {
	const headers = { accept: 'application/vnd.github+json' };
	if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
	const response = await fetch(`https://api.github.com/repos/${repo}/issues/${issue}/labels`, {
		headers,
		signal: AbortSignal.timeout(10_000)
	});
	if (!response.ok) throw new Error(`GitHub svarade ${response.status} för #${issue}`);
	return (await response.json()).map((label) => label.name);
};

/** True when the PR the tool creates is for this repo; other repos have their own check. */
export function isThisRepo(toolInput) {
	if (!toolInput?.owner || !toolInput?.repo) return true;
	return `${toolInput.owner}/${toolInput.repo}`.toLowerCase() === REPO.toLowerCase();
}

/** The words of one shell command: cut at an unquoted `|`, `&`, `;`, `)` or line break. */
function oneCommand(text) {
	let quote = null;
	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (char === '\\' && quote !== "'") i++;
		else if (quote) quote = char === quote ? null : quote;
		else if (char === '"' || char === "'") quote = char;
		else if ('|&;)\n'.includes(char)) return text.slice(0, i);
	}
	return text;
}

/**
 * The PR text in a Bash command that creates a PR in `repo` with `gh api repos/<repo>/pulls`, or null
 * when the command does not. The shell is not run: the text is the command itself (inline body and
 * heredocs) plus the files it hands to gh. `complete` is false when part of the text comes from
 * something only the shell knows: a variable, `$'…'`, a pipe or a file that could not be read.
 */
export function prFromCommand(command, repo, cwd = process.cwd()) {
	const path = new RegExp(`(?:^|[\\s"'/])repos/${repo}/pulls(?=["'\\s]|$)`, 'i');
	const creates = String(command ?? '')
		.split(/\bgh\s+api\b/)
		.slice(1)
		.map(oneCommand)
		.some(
			(call) =>
				path.test(call) &&
				!/(?:-X|--method)[\s=]*["']?GET\b/i.test(call) &&
				/\s(?:-X|--method)[\s=]*["']?POST\b|\s(?:-[fF]|--(?:raw-)?field\b|--input\b)/.test(call)
		);
	if (!creates) return null;

	const assigned = Object.fromEntries(
		[...command.matchAll(/(?:^|[\s;&(])([A-Za-z_]\w*)=["']?([^\s"';&)]+)/g)].map((m) => [
			m[1],
			m[2]
		])
	);
	const expand = (name) =>
		name.replace(/\$\{?(\w+)\}?/g, (all, key) => assigned[key] ?? process.env[key] ?? all);
	// What the command writes itself is in the command only when it is a heredoc on the same line.
	const written = new Map();
	for (const line of command.split('\n')) {
		for (const [, name] of line.matchAll(/>\s*["']?([^\s"'<>;&|)]+)/g)) {
			written.set(resolve(cwd, expand(name)), /<<-?\s*["']?\w/.test(line));
		}
	}
	const stdinIsHeredoc = /--input[\s=]+-[^\n|]*<<|<<[^\n|]*--input[\s=]+-/.test(command);
	let text = command;
	let complete =
		!/\bbody=["']?(?:`|\$(?!\(\s*(?:cat\s|<)))|\bbody=[^\n]*\$\w|--input[\s=]+<\(/.test(command);
	for (const [, name] of command.matchAll(
		/(?:body=@|--input[\s=]|\$\(\s*(?:cat\s|<))\s*["']?([^\s"'<>;&|)]+)/g
	)) {
		const file = resolve(cwd, expand(name));
		if (name === '-' || written.has(file)) {
			complete &&= name === '-' ? stdinIsHeredoc : written.get(file);
			continue;
		}
		try {
			text += `\n${readFileSync(file, 'utf8')}`;
		} catch {
			complete = false;
		}
	}
	// The lines the check looks for start a line: undo JSON's \\n and put the body on a line of its own.
	text = text.replace(/\\n/g, '\n').replace(/\bbody["']?\s*[=:]\s*["']?/g, '\n');
	return { text, complete };
}

async function runHook() {
	const input = JSON.parse(readFileSync(0, 'utf8'));
	const pr =
		input.tool_name === 'Bash'
			? prFromCommand(input.tool_input?.command, REPO, input.cwd)
			: { text: input.tool_input?.body, complete: true };
	if (!pr) return;
	if (!isThisRepo(input.tool_input)) return;
	let problem;
	try {
		problem = await planProblem(pr.text, githubLabels(REPO));
	} catch (error) {
		console.log(
			JSON.stringify({
				systemMessage: `Kunde inte kontrollera planens etikett (${error.message}). CI-kontrollen Plan godkänd avgör.`
			})
		);
		return;
	}
	if (problem && !pr.complete) {
		console.log(
			JSON.stringify({
				systemMessage: `Kunde inte läsa hela PR-texten ur kommandot. CI-kontrollen Plan godkänd avgör: ${problem}`
			})
		);
		return;
	}
	if (problem) {
		process.stderr.write(`${problem}\n`);
		process.exit(2);
	}
}

async function runCi() {
	const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
	const problem = await planProblem(event.pull_request?.body, githubLabels(REPO));
	if (problem) {
		console.log(`::error::${problem}`);
		process.exit(1);
	}
	console.log('Planen är godkänd.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	await (process.argv.includes('--ci') ? runCi() : runHook());
}
