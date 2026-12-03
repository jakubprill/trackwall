import { z } from "zod";

/**
 * What GitLab says about an access token (ADR-309): the account it belongs to (`GET /user`) and its scopes and last day
 * (`GET /personal_access_tokens/self`, which answers for project and group access tokens too, as they are personal
 * access tokens of the bot account GitLab made for them). Only reads; running `glab` is in `hosting.ts`.
 */

export const GitLabUser = z.object({
  username: z.string().min(1),
  /** `true` for the account of a project or group access token or a service account; older GitLabs leave it out. */
  bot: z.boolean().optional(),
});
export type GitLabUser = z.infer<typeof GitLabUser>;

export const GitLabTokenSelf = z.object({
  scopes: z.array(z.string()),
  /** `YYYY-MM-DD`, or `null` for a token without an end. */
  expires_at: z.string().nullable(),
});
export type GitLabTokenSelf = z.infer<typeof GitLabTokenSelf>;

export const GITLAB_USER_PATH = "user";
export const GITLAB_TOKEN_SELF_PATH = "personal_access_tokens/self";

/** The variable glab takes a token from in place of the one it keeps for the host. */
export const GLAB_TOKEN_ENV = "GITLAB_TOKEN";
