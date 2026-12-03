import {
  type AgentIdentities,
  AgentIdentities as AgentIdentitiesSchema,
  type AgentIdentity as AgentIdentityEntry,
  type AgentIdentityState,
  type AgentTokenCheck,
  agentTokenSecret,
} from "@trackwall/protocol";
import { configOrProblem, DomainError, messageOf } from "../../infra/errors.ts";
import { type DescribedToken, judgeToken } from "./token-judgement.ts";

/**
 * Agent identities (§4.31, ADR-309): the account agents talk to a GitLab host as, instead of the user's, and the
 * signature that ends what they write on a repo host. A pasted token is checked with the repo host before anything is
 * kept; a token that passes goes encrypted into mise in the projects folder, the only place it is kept, and
 * `workspace.yaml` gets the host, the account and the variables sessions get it under. The token is never logged,
 * returned or kept in memory past the request. Sessions take it from mise when they start (`session-env.ts` in `agents`).
 */

export interface AgentIdentityDeps {
  repos: {
    /** `invalid_config` for a bad key. */
    agentIdentities(): AgentIdentities;
    setAgentIdentities(identities: AgentIdentities): void;
    /** `invalid_config` for a bad key. */
    agentSignature(): string | null;
    setAgentSignature(signature: string | null): void;
  };
  gitlab: {
    /** The account glab is signed in as on `host`; throws when it cannot say. */
    signedInUser(host: string): Promise<string>;
    /** What GitLab says about `token` on `host`; throws when GitLab refuses it or cannot be reached. */
    describe(host: string, token: string): Promise<DescribedToken>;
  };
  mise: {
    /** Keeps `value` as `name`, encrypted, in the projects folder's mise config (`mise_unavailable` when mise refuses). */
    setProjectsSecret(name: string, value: string): Promise<void>;
    /** The variables mise gives the projects folder now, with why it cannot when it cannot. */
    projectsEnv(): Promise<{ vars: Record<string, string>; problem: string | null }>;
  };
  /** Today as `YYYY-MM-DD` in UTC. */
  today: () => string;
  log: (msg: string) => void;
}

export class AgentIdentity {
  readonly #deps: AgentIdentityDeps;

  constructor(deps: AgentIdentityDeps) {
    this.#deps = deps;
  }

  state(): AgentIdentityState {
    const identities = configOrProblem(() => this.#deps.repos.agentIdentities(), []);
    const signature = configOrProblem(() => this.#deps.repos.agentSignature(), null);
    const problem = [identities.problem, signature.problem].filter((p) => p !== null).join("\n") || null;
    return { identities: identities.value, signature: signature.value, problem };
  }

  async check(host: string, token: string): Promise<AgentTokenCheck> {
    let described: DescribedToken;
    try {
      described = await this.#deps.gitlab.describe(host, token);
    } catch (err) {
      throw new DomainError("bad_request", `${host} did not accept the token: ${messageOf(err)}`);
    }
    const own = await this.#deps.gitlab.signedInUser(host).catch(() => null);
    return judgeToken(described, own, this.#deps.today());
  }

  async save(host: string, token: string, variables: readonly string[]): Promise<AgentIdentityState> {
    const others = this.#deps.repos.agentIdentities().filter((i) => i.host !== host);
    const check = await this.check(host, token);
    if (check.refusal !== null) throw new DomainError("bad_request", check.refusal);
    const entry: AgentIdentityEntry = { host, account: check.account, variables: [...variables], expiresAt: check.expiresAt };
    const identities = AgentIdentitiesSchema.safeParse([...others, entry]);
    if (!identities.success) throw new DomainError("bad_request", identities.error.issues.map((issue) => issue.message).join("; "));
    const secret = agentTokenSecret(host);
    await this.#deps.mise.setProjectsSecret(secret, token);
    await this.#givenBack(secret, token);
    this.#deps.repos.setAgentIdentities(identities.data);
    this.#deps.log(`agents talk to ${host} as ${check.account} from their next start; the token is ${secret} in mise`);
    return this.state();
  }

  remove(host: string): AgentIdentityState {
    this.#deps.repos.setAgentIdentities(this.#deps.repos.agentIdentities().filter((i) => i.host !== host));
    this.#deps.log(`agents talk to ${host} as the user again from their next start`);
    return this.state();
  }

  setSignature(signature: string | null): AgentIdentityState {
    this.#deps.repos.setAgentSignature(signature);
    return this.state();
  }

  /**
   * A secret mise keeps but does not give back (the folder's config not trusted, no age key to decrypt with) would leave
   * sessions on the user's token without a word, so the save stops here and says why.
   */
  async #givenBack(secret: string, token: string): Promise<void> {
    const env = await this.#deps.mise.projectsEnv();
    if (env.vars[secret] === token) return;
    const why = env.problem ?? "mise does not give it back";
    throw new DomainError(
      "mise_unavailable",
      `mise kept the token as ${secret}, but sessions in the projects folder would not get it: ${why}`,
    );
  }
}
