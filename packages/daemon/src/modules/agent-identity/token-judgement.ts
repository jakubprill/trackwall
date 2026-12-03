import { AGENT_TOKEN_EXPIRY_WARNING_DAYS, type AgentTokenCheck, tokenDaysLeft } from "@trackwall/protocol";

/**
 * What Trackwall makes of a token GitLab described (ADR-309): it refuses one that would not change whose name agents
 * write under (the user's own) or that can do more than any agent should (`sudo`, `admin_mode`) or too little (no `api`),
 * and warns about the rest, which the user may accept. A pure function, so every rule has a unit test.
 */

/** Scopes that let a token act as another user or as an administrator. */
const TOO_POWERFUL = ["sudo", "admin_mode"];
/** The scope an agent needs to comment, reply and describe a merge request. */
const NEEDED = "api";

export interface DescribedToken {
  account: string;
  bot: boolean | undefined;
  scopes: readonly string[];
  /** `YYYY-MM-DD`, or `null` without an end. */
  expiresAt: string | null;
}

/**
 * `own` is the account glab is signed in as on the host, `null` when it could not be asked; `today` is `YYYY-MM-DD`
 * in UTC, as GitLab counts a token's last day.
 */
export function judgeToken(token: DescribedToken, own: string | null, today: string): AgentTokenCheck {
  const powerful = token.scopes.filter((scope) => TOO_POWERFUL.includes(scope));
  const refusal =
    own !== null && token.account.toLowerCase() === own.toLowerCase()
      ? `This token belongs to you (@${own}), so agents would still write as you. Create a project or group access token instead.`
      : powerful.length > 0
        ? `The token has ${powerful.join(" and ")}, which lets it act as another user or as an administrator. An agent needs only ${NEEDED}.`
        : token.scopes.includes(NEEDED)
          ? null
          : `The token lacks the ${NEEDED} scope, so agents could not comment with it.`;
  return {
    account: token.account,
    bot: token.bot === true,
    scopes: [...token.scopes],
    expiresAt: token.expiresAt,
    refusal,
    warnings: refusal === null ? warnings(token, own, today) : [],
  };
}

function warnings(token: DescribedToken, own: string | null, today: string): string[] {
  const days = token.expiresAt === null ? null : tokenDaysLeft(token.expiresAt, today);
  return [
    own === null ? "glab is not signed in to this host, so Trackwall could not check that the token is not yours." : null,
    token.bot === true
      ? null
      : `@${token.account} is an ordinary account, not the bot of a project or group access token: fine only if it is a separate account for agents.`,
    days === null
      ? "The token never expires. Give it an end date and replace it when it ends."
      : days < AGENT_TOKEN_EXPIRY_WARNING_DAYS
        ? `The token expires in ${days} ${days === 1 ? "day" : "days"} (${token.expiresAt}). Create a new one and paste it here.`
        : null,
  ].filter((line) => line !== null);
}
