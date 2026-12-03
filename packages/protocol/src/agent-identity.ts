import { z } from "zod";
import { apiEndpoints } from "./api.ts";
import { HostName } from "./repo-hosts.ts";

/**
 * Contract of the `agent-identity` module (§4.31, ADR-309): the account agents talk to a GitLab host as, instead of the
 * user's own, and the signature that ends everything agents write on a repo host. The bot's token is a secret of mise
 * in the projects folder, encrypted with the user's age key; `workspace.yaml` keeps only which host it is for, the
 * account it belongs to and the variables a session gets it under. Every action is `POST /api/agent-identity/<action>`,
 * only from the UI: no MCP tool changes who agents are.
 */

/** An environment variable name Copilot CLI's comma-separated `--secret-env-vars` can carry (ADR-93). */
export const ENV_VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The variables a session gets the bot's token under, unless the user names others: glab's and most GitLab MCP servers'. */
export const DEFAULT_AGENT_TOKEN_VARIABLES = ["GITLAB_TOKEN", "GITLAB_PERSONAL_ACCESS_TOKEN"] as const;

/**
 * The mise variable that holds the bot's token for `host`: one per host, a name mise and Copilot CLI accept, with the
 * `TOKEN` segment that makes the daemon mask it anywhere it appears.
 */
export function agentTokenSecret(host: string): string {
  return `TRACKWALL_AGENT_TOKEN_${host.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

/** A token that ends sooner than this many days is worth replacing now: the check before saving and Settings both warn. */
export const AGENT_TOKEN_EXPIRY_WARNING_DAYS = 14;

/** Whole days from `today` to a token's last day, both `YYYY-MM-DD`; negative once it ended. */
export function tokenDaysLeft(expiresAt: string, today: string): number {
  return Math.round((Date.parse(`${expiresAt}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

const TokenVariable = z.string().regex(ENV_VARIABLE_NAME, "an environment variable name, e.g. GITLAB_TOKEN");

/** One GitLab host's agent identity, as `workspace.yaml` keeps it: never the token, which mise keeps. */
export const AgentIdentity = z
  .object({
    host: HostName,
    /** The username the token belongs to, from the check before it was saved (`jprill.ai`). */
    account: z.string().min(1).max(255),
    /** The variables a session gets the token under, in place of the user's. */
    variables: z.array(TokenVariable).min(1).max(10),
    /** The token's last day (`YYYY-MM-DD`) from the check; `null` when it never expires. */
    expiresAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
  })
  .strict();
export type AgentIdentity = z.infer<typeof AgentIdentity>;

/** `agentIdentity` in `workspace.yaml`: one entry per host, and each variable in one entry only, so a session gets one token under it. */
export const AgentIdentities = z
  .array(AgentIdentity)
  .max(20)
  .refine((ids) => new Set(ids.map((i) => i.host)).size === ids.length, "the same host appears twice")
  .refine((ids) => {
    const names = ids.flatMap((i) => i.variables);
    return new Set(names).size === names.length;
  }, "the same variable is named by two hosts");
export type AgentIdentities = z.infer<typeof AgentIdentities>;

/** `agentSignature` in `workspace.yaml`: the line agents end what they write on a repo host with. */
export const AgentSignature = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\r\n]*$/, "one line");
export type AgentSignature = z.infer<typeof AgentSignature>;

/** A token as pasted: never logged, never returned. */
const PastedToken = z.string().trim().min(8).max(512).regex(/^\S+$/, "a token without spaces");

/** What the repo host says about a pasted token, and what Trackwall makes of it. */
export const AgentTokenCheck = z.object({
  /** The username the token belongs to. */
  account: z.string(),
  /** Whether GitLab made the account for a project or group access token, or a service account. */
  bot: z.boolean(),
  scopes: z.array(z.string()),
  expiresAt: z.string().nullable(),
  /** Why the token cannot be saved (it is the user's own, or it can do too much); `null` when it can. */
  refusal: z.string().nullable(),
  /** What the user should know but may accept, each in one sentence. */
  warnings: z.array(z.string()),
});
export type AgentTokenCheck = z.infer<typeof AgentTokenCheck>;

/** What an action leaves: the identities, the signature, and why either key of `workspace.yaml` cannot be read. */
export const AgentIdentityState = z.object({
  identities: z.array(AgentIdentity),
  signature: z.string().nullable(),
  problem: z.string().nullable(),
});
export type AgentIdentityState = z.infer<typeof AgentIdentityState>;

const endpoint = apiEndpoints("agent-identity");
const TokenOf = z.object({ host: HostName, token: PastedToken }).strict();

export const agentIdentityApi = {
  /** Asks the repo host who owns `token`; saves nothing. */
  check: endpoint("check", TokenOf, AgentTokenCheck),
  /**
   * Checks `token` again, and unless the check refuses it, keeps it encrypted in mise in the projects folder and
   * writes the host's entry; a refused token is `bad_request` with the refusal.
   */
  save: endpoint("save", TokenOf.extend({ variables: z.array(TokenVariable).min(1).max(10) }).strict(), AgentIdentityState),
  /** Removes the host's entry, so agents use the user's token there again; the token stays in mise until the user removes it. */
  remove: endpoint("remove", z.object({ host: HostName }).strict(), AgentIdentityState),
  /** `null` removes the signature. */
  setSignature: endpoint("set-signature", z.object({ signature: AgentSignature.nullable() }).strict(), AgentIdentityState),
};
