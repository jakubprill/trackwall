/**
 * Fake `gh` and `glab` for repo hosting tests. The first argument is a JSON file with the test settings; then the
 * arguments as the daemon passes them: `api --hostname <host> <path>`, `api --hostname <host> graphql -f query=… <fields>`
 * (answered from `apiResponses.graphql`), `auth status --hostname <host>` or
 * `repo clone <repo> <directory>`.
 * Every call appends to `log` the arguments and the environment variables the daemon is meant to set.
 * Like glab 1.131 and newer, a failed call with `NO_PROMPT` set says only that the variable is deprecated (#557).
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { z } from "zod";

const Config = z.object({
  log: z.string(),
  /** Repos in the shape of the hosting API response, split into pages by `page` and `per_page` from the query. */
  repos: z.array(z.unknown()).default([]),
  /** A message on stderr and code 1 for `api` with the given `--hostname`. */
  apiErrors: z.record(z.string(), z.string()).default({}),
  /** A message on stderr and code 1 for `api` with the given path without its query (a job log gone from the repo host). */
  apiPathErrors: z.record(z.string(), z.string()).default({}),
  /** A raw `api` response instead of pages from `repos`. */
  apiRaw: z.string().optional(),
  /**
   * `api` responses by the path without its query, for anything other than the repo list (merge requests, checks); a
   * string is written as it is (a job's log), anything else as JSON.
   */
  apiResponses: z.record(z.string(), z.unknown()).default({}),
  /** Repos whose clone ends in an error with this message. */
  cloneErrors: z.record(z.string(), z.string()).default({}),
  cloneDelayMs: z.number().default(0),
  /** A message on stderr and code 1 for `auth status` with the given `--hostname`; any other host is signed in. */
  authErrors: z.record(z.string(), z.string()).default({}),
  /**
   * `api` responses for a call with `GITLAB_TOKEN` in its environment (ADR-309), by that token and then by path; a token
   * not listed fails as GitLab answers an unknown token.
   */
  apiResponsesByToken: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
});

const NO_PROMPT_DEPRECATED =
  "DEPRECATION WARNING: The environment variable NO_PROMPT has been deprecated and will be removed in future releases. Use GLAB_NO_PROMPT instead.";

const [configFile, ...args] = process.argv.slice(2);
if (!configFile) throw new Error("missing fake settings file");
const config = Config.parse(JSON.parse(readFileSync(configFile, "utf8")));
const env = Object.fromEntries(
  ["GH_HOST", "GITLAB_HOST", "GH_PROMPT_DISABLED", "GLAB_NO_PROMPT", "NO_PROMPT", "GIT_TERMINAL_PROMPT", "GIT_DIR"].map((name) => [
    name,
    process.env[name],
  ]),
);
// Whether a token came in the environment, never the token itself, as a log of the daemon's would.
const token = process.env.GITLAB_TOKEN;
appendFileSync(config.log, `${JSON.stringify({ args, env: { ...env, GITLAB_TOKEN: token === undefined ? undefined : "(set)" } })}\n`);

const [command, subcommand] = args;
if (command === "api") {
  const apiError = config.apiErrors[args[2] ?? ""];
  if (apiError) fail(apiError);
  if (config.apiRaw !== undefined) {
    process.stdout.write(config.apiRaw);
    process.exit(0);
  }
  // A GraphQL call ends with its variables, not a path.
  const path = args[3] === "graphql" ? "graphql" : (args.at(-1) ?? "");
  const pathError = config.apiPathErrors[path.split("?")[0] ?? ""];
  if (pathError) fail(pathError);
  if (token !== undefined) {
    const byPath = config.apiResponsesByToken[token];
    if (byPath === undefined) fail("401 Unauthorized");
    process.stdout.write(JSON.stringify(byPath[path.split("?")[0] ?? ""] ?? null));
    process.exit(0);
  }
  const response = config.apiResponses[path.split("?")[0] ?? ""];
  if (response !== undefined) {
    // A string is a plain-text answer, such as a job's log.
    process.stdout.write(typeof response === "string" ? response : JSON.stringify(response));
    process.exit(0);
  }
  const query = new URL(path, "https://host/").searchParams;
  const page = Number(query.get("page"));
  const perPage = Number(query.get("per_page"));
  process.stdout.write(JSON.stringify(config.repos.slice((page - 1) * perPage, page * perPage)));
} else if (command === "auth" && subcommand === "status") {
  const authError = config.authErrors[args[3] ?? ""];
  if (authError) fail(authError);
  process.stdout.write(`Logged in to ${args[3]}\n`);
} else if (command === "repo" && subcommand === "clone") {
  const [, , repo, dest] = args;
  if (!repo || !dest) fail("missing repo or directory");
  await new Promise((resolve) => setTimeout(resolve, config.cloneDelayMs));
  const error = config.cloneErrors[repo];
  if (error) fail(error);
  mkdirSync(dest);
  execFileSync("git", ["init", "-q", "-b", "main", dest]);
} else {
  fail(`unknown command ${args.join(" ")}`);
}

function fail(message: string): never {
  if (process.env.NO_PROMPT !== undefined) {
    process.stderr.write(`${NO_PROMPT_DEPRECATED}\n\n   ERROR\n\n`);
    process.exit(1);
  }
  process.stderr.write(`${message}\n`);
  process.exit(1);
}
