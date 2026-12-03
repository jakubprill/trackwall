import {
  HOST_CLI,
  type HostedProject,
  type HostedRepo,
  hostKey,
  MAX_REMOTE_REPO_PAGES,
  type MergeRequest,
  type MergeRequestForm,
  type MergeRequestThreads,
  type RemoteRepoMore,
  type RemoteRepoSearch,
  type RepoHost,
  type RepoHostKind,
} from "@trackwall/protocol";
import { runProgram } from "../../infra/run-program.ts";
import { gitEnv } from "./git.ts";
import { findMergeRequest, jobLogPath, mergeRequestFormUrl } from "./hosted-merge-request.ts";
import { findMergeRequestThreads, type ThreadsOf } from "./hosted-merge-request-threads.ts";
import { githubApi, gitlabApi, type HostedRepoFilter, type HostingApi, type ListedRepo } from "./hosted-repo.ts";
import { GITLAB_TOKEN_SELF_PATH, GITLAB_USER_PATH, GitLabTokenSelf, GitLabUser, GLAB_TOKEN_ENV } from "./hosted-token.ts";

/**
 * Repo hosts in the `vcs` module (§4.5, ADR-19): the list of repos available to the user, a clone of the chosen one and the
 * merge request of a task branch with its pipeline (ADR-77), through `gh` (GitHub) and `glab` (GitLab). Sign-in and the token belong to those programs (`gh auth login`, `glab auth login`),
 * so Trackwall neither sees nor stores the user's token, and the clone uses the protocol (SSH or HTTPS) and credentials
 * the user set in them. The one token Trackwall handles is an agent identity's (ADR-309): checked here by passing it to
 * `glab api` in the environment only, never in an argument or a log.
 */

/** The repo host's program with arguments before the command; in tests a fake run by Bun or Node. */
interface HostingCli {
  command: string;
  args: readonly string[];
}

export type HostingClis = Record<RepoHostKind, HostingCli>;

export const HOSTING_CLIS: HostingClis = {
  github: { command: HOST_CLI.github, args: [] },
  gitlab: { command: HOST_CLI.gitlab, args: [] },
};

const APIS: Record<RepoHostKind, HostingApi> = { github: githubApi, gitlab: gitlabApi };

/** The most GitHub and GitLab allow per page. */
const PAGE_SIZE = 100;
/** One API page; taking longer usually means there is no network or the VPN is down. */
const PAGE_TIMEOUT_MS = 30_000;
/**
 * How long a fetched page serves later queries: a search filtered in the daemon (GitHub, a short query in GitLab) does
 * not fetch the list on every keystroke, "Show more" fetches only the new page, and a new repo on the repo host appears
 * after this time at the latest.
 */
const CACHE_MS = 60_000;
/**
 * A clone of a large repo takes minutes, but ssh waiting for host key confirmation in a hidden console would take
 * forever. After this time the clone has failed; git started by `gh` / `glab` may however keep running,
 * because it is not in a process group (§4.5).
 */
const CLONE_TIMEOUT_MS = 30 * 60_000;

/** The most of a job's log read: a job that prints more than this is rare, and its page has the end. */
const JOB_LOG_MAX_BYTES = 8 * 1024 * 1024;

export interface HostedRepos {
  /** In the repo host's order (`HostingApi`). */
  repos: HostedRepo[];
  /** The last fetched page was full: below `MAX_REMOTE_REPO_PAGES` a `next-page`, at it a `narrow` (`HostRepos`). */
  more: RemoteRepoMore;
}

interface ReposPage {
  items: ListedRepo[];
  received: number;
}

export class Hosting {
  private readonly clis: HostingClis;
  private readonly cache = new Map<string, { at: number; fetched: Promise<ReposPage> }>();

  constructor(clis: HostingClis) {
    this.clis = clis;
  }

  /**
   * Repos matching `search`: `query` case-insensitively in the full name or description (an empty one is all of them),
   * and the filters, on as many pages as the repo host's API fetches for `search.pages`.
   */
  async repos(host: RepoHost, search: RemoteRepoSearch): Promise<HostedRepos> {
    const api = APIS[host.kind];
    const { pages, ...filter } = search;
    const serverFilter = api.serverFilter(filter);
    const listed: ListedRepo[] = [];
    let full = true;
    let fetched = 0;
    while (full && fetched < api.pages(pages)) {
      fetched++;
      const page = await this.pageCached(host, fetched, serverFilter);
      listed.push(...page.items);
      full = page.received === PAGE_SIZE;
    }
    const more = !full ? "none" : fetched < MAX_REMOTE_REPO_PAGES ? "next-page" : "narrow";
    const repos = uniqueByName(listed)
      .filter((r) => matches(r, filter, serverFilter))
      .map(({ language: _, ...repo }) => repo);
    return { repos, more };
  }

  /** A clone of `fullName` into `dest` (a directory that does not exist yet). */
  async clone(host: RepoHost, fullName: string, dest: string): Promise<void> {
    await this.run(host, ["repo", "clone", fullName, dest], CLONE_TIMEOUT_MS);
  }

  /** The address of the repo host's new merge request form with `form` filled in (ADR-77); nothing is sent to the repo host. */
  mergeRequestForm(project: HostedProject, form: MergeRequestForm): string {
    return mergeRequestFormUrl(project, form);
  }

  /**
   * The most recently updated merge request from `branch` in `project`, with its pipeline (ADR-77); `null` when there is
   * none. Only reads: the user creates the merge request in the repo host's form.
   */
  mergeRequest(project: HostedProject, branch: string): Promise<MergeRequest | null> {
    const host = { kind: project.kind, host: project.host };
    return findMergeRequest((path, schema) => this.api(host, path, (json) => schema.parse(json)), project, branch);
  }

  /**
   * The unresolved threads of merge request `mr` in `project` (ADR-256), read now: only on the user's request, so a
   * review's comments go to the agent as the repo host shows them.
   */
  mergeRequestThreads(project: HostedProject, mr: ThreadsOf): Promise<MergeRequestThreads> {
    const host = { kind: project.kind, host: project.host };
    return findMergeRequestThreads(
      {
        rest: (path, schema) => this.api(host, path, (json) => schema.parse(json)),
        graphql: (query, variables, schema) => this.graphql(host, query, variables, (json) => schema.parse(json)),
      },
      project,
      mr,
    );
  }

  /**
   * The log of a failed job as the repo host gives it (ADR-197), up to `JOB_LOG_MAX_BYTES`; `cut` when it was longer, so
   * the end is missing. Read only on the user's request: logs are large.
   */
  async jobLog(project: HostedProject, job: string): Promise<{ raw: string; cut: boolean }> {
    const host = { kind: project.kind, host: project.host };
    const { stdout, truncated } = await this.run(host, ["api", "--hostname", host.host, jobLogPath(project, job)], PAGE_TIMEOUT_MS, {
      maxBytes: JOB_LOG_MAX_BYTES,
    });
    return { raw: stdout.toString("utf8"), cut: truncated };
  }

  /** Resolves when `gh` or `glab` is signed in to `host` (`auth status` ends with 0); the doctor asks it (ADR-101). */
  async signedIn(host: RepoHost, timeoutMs: number): Promise<void> {
    await this.run(host, ["auth", "status", "--hostname", host.host], timeoutMs);
  }

  /** The account `glab` is signed in as on GitLab `host`, for telling a pasted token from the user's own (ADR-309). */
  async gitlabSignedInUser(host: string): Promise<GitLabUser> {
    return this.apiCall({ kind: "gitlab", host }, [GITLAB_USER_PATH], (json) => GitLabUser.parse(json));
  }

  /**
   * Who `token` belongs to on GitLab `host` and what it may do (ADR-309). The token reaches `glab` in its environment
   * only, never as an argument, and only for these two reads.
   */
  async gitlabToken(host: string, token: string): Promise<{ user: GitLabUser; self: GitLabTokenSelf }> {
    const repoHost = { kind: "gitlab" as const, host };
    const env = { [GLAB_TOKEN_ENV]: token };
    const [user, self] = await Promise.all([
      this.apiCall(repoHost, [GITLAB_USER_PATH], (json) => GitLabUser.parse(json), env),
      this.apiCall(repoHost, [GITLAB_TOKEN_SELF_PATH], (json) => GitLabTokenSelf.parse(json), env),
    ]);
    return { user, self };
  }

  /** A failed fetch does not stay in memory, so "Try again" after signing in asks the repo host anew. */
  private pageCached(host: RepoHost, page: number, filter: HostedRepoFilter): Promise<ReposPage> {
    const now = Date.now();
    for (const [key, entry] of this.cache) if (now - entry.at > CACHE_MS) this.cache.delete(key);
    const api = APIS[host.kind];
    const key = `${hostKey(host)}\n${page}\n${JSON.stringify(filter)}`;
    const cached = this.cache.get(key);
    if (cached) return cached.fetched;
    const fetched = this.api(host, api.reposPage(page, PAGE_SIZE, filter), (json) => api.parseReposPage(json));
    this.cache.set(key, { at: now, fetched });
    fetched.catch(() => this.cache.delete(key));
    return fetched;
  }

  /** One `<cli> api` call; the response is outside data, so JSON checked by `parse`, and an error without a dump of it. */
  private api<T>(host: RepoHost, path: string, parse: (json: unknown) => T): Promise<T> {
    return this.apiCall(host, [path], parse);
  }

  /**
   * One `gh api graphql` call: the query is the daemon's own, and the variables go as fields (`-f` for text, which `gh`
   * takes as it is, `-F` only for numbers), never into the query.
   */
  private graphql<T>(host: RepoHost, query: string, variables: Record<string, string | number>, parse: (json: unknown) => T): Promise<T> {
    const fields = Object.entries(variables).flatMap(([name, value]) =>
      typeof value === "number" ? ["-F", `${name}=${value}`] : ["-f", `${name}=${value}`],
    );
    return this.apiCall(host, ["graphql", "-f", `query=${query}`, ...fields], parse);
  }

  private async apiCall<T>(host: RepoHost, args: string[], parse: (json: unknown) => T, env: NodeJS.ProcessEnv = {}): Promise<T> {
    const { stdout } = await this.run(host, ["api", "--hostname", host.host, ...args], PAGE_TIMEOUT_MS, { env });
    try {
      return parse(JSON.parse(stdout.toString("utf8")));
    } catch {
      throw new Error(`${HOST_CLI[host.kind]} api returned a response that does not match the ${host.host} API`);
    }
  }

  private run(host: RepoHost, args: string[], timeoutMs: number, opts: { maxBytes?: number; env?: NodeJS.ProcessEnv } = {}) {
    const cli = this.clis[host.kind];
    const { env = {}, ...rest } = opts;
    return runProgram(cli.command, [...cli.args, ...args], {
      label: `${HOST_CLI[host.kind]} ${args[0]}`,
      env: { ...gitEnv(), ...APIS[host.kind].env(host.host), ...env },
      timeoutMs,
      ...rest,
    });
  }
}

/**
 * Pages cached at different moments of a list ordered by activity can share a repo that moved between them; the first
 * one stays, so a row appears once.
 */
function uniqueByName(repos: ListedRepo[]): ListedRepo[] {
  const seen = new Set<string>();
  return repos.filter((r) => !seen.has(r.fullName) && seen.add(r.fullName));
}

/** The parts of `filter` the repo host did not apply itself (empty in `server`), case-insensitively. */
function matches(repo: ListedRepo, filter: HostedRepoFilter, server: HostedRepoFilter): boolean {
  const q = filter.query.toLowerCase();
  const byQuery = server.query !== "" || repo.fullName.toLowerCase().includes(q) || (repo.description ?? "").toLowerCase().includes(q);
  const byTopic = server.topic !== "" || filter.topic === "" || repo.topics.some((t) => sameWord(t, filter.topic));
  const byLanguage = server.language !== "" || filter.language === "" || sameWord(repo.language ?? "", filter.language);
  return byQuery && byTopic && byLanguage;
}

function sameWord(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
