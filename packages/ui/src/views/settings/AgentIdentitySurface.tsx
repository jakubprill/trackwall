import { type AgentIdentity, type AgentTokenCheck, agentIdentityApi, type WorkspaceSettings, workspaceApi } from "@trackwall/protocol";
import { BookOpen, TriangleAlert } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { SavedAs } from "@/components/SavedAs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DEFAULT_VARIABLES_TEXT, expiryWarning, parseVariables } from "@/lib/agent-identity";
import { post } from "@/lib/api";
import { docsUrl } from "@/lib/config-files";
import type { Connection } from "@/lib/connection";
import { useOpenWebLink } from "@/lib/desktop";
import { useAction } from "@/lib/use-action";
import { type RemoteHandle, useRemote } from "@/lib/use-remote";
import { SettingsRead } from "./SettingsRead.tsx";

/**
 * The account agents talk to a GitLab host as (ADR-309): the saved ones with their token's end, and a form that checks a
 * pasted project or group access token with the host before saving it. The token goes to the daemon only, which keeps
 * it encrypted in mise; the page forgets it once saved.
 */
export function AgentIdentitySurface({ conn, settings }: { conn: Connection; settings: RemoteHandle<WorkspaceSettings> }) {
  const openLink = useOpenWebLink(conn);
  const loadHosts = useCallback(() => post(conn, workspaceApi.repoHosts, {}), [conn]);
  const hosts = useRemote(loadHosts);
  const gitlabHosts = (hosts.data ?? []).filter((h) => h.kind === "gitlab").map((h) => h.host);
  const data = settings.data;
  const remove = useAction((host: string) => post(conn, agentIdentityApi.remove, { host }), settings.reload);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="flex flex-col gap-4 p-4">
      <p className="text-muted-foreground text-sm">
        Whatever an agent writes on GitLab shows the owner of the token its tools use, which is you today. Give agents a project or group
        access token instead, and GitLab shows its bot account, such as jprill.ai. Its role decides what agents may do: Reporter lets them
        comment and reply but not push or merge, so your merge requests stay yours. Trackwall keeps the token encrypted with your age key in
        mise, never in workspace.yaml, and sessions get it from their next start.
      </p>
      <Button variant="ghost" size="sm" className="self-start" onClick={() => void openLink(docsUrl("agent-identity"))}>
        <BookOpen aria-hidden />
        How to create the token
      </Button>
      <SettingsRead settings={settings} />
      {data?.agentIdentitiesProblem && <p className="text-destructive text-xs break-words">{data.agentIdentitiesProblem}</p>}
      {data && data.agentIdentities.length > 0 && (
        <ul className="flex flex-col gap-2">
          {data.agentIdentities.map((identity) => (
            <SavedIdentity
              key={identity.host}
              identity={identity}
              warning={expiryWarning(identity, today)}
              busy={remove.pending}
              onRemove={() => remove.run(identity.host)}
            />
          ))}
        </ul>
      )}
      {remove.error && <p className="text-destructive text-xs break-words">{remove.error}</p>}
      {data && gitlabHosts.length === 0 && hosts.data && (
        <p className="text-muted-foreground text-sm">Add your GitLab host under Repo hosts first.</p>
      )}
      {data && gitlabHosts.length > 0 && <TokenForm conn={conn} hosts={gitlabHosts} onSaved={settings.reload} />}
      {data && <SavedAs configKey="agentIdentity" configFile={data.configFile} />}
    </div>
  );
}

function SavedIdentity({
  identity,
  warning,
  busy,
  onRemove,
}: {
  identity: AgentIdentity;
  warning: string | null;
  busy: boolean;
  onRemove: () => void;
}) {
  return (
    <li className="flex flex-col gap-1 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>
          Agents write on <span className="font-mono">{identity.host}</span> as <span className="font-medium">{identity.account}</span>
        </span>
        <Button variant="ghost" size="sm" className="ml-auto" disabled={busy} onClick={onRemove}>
          Remove
        </Button>
      </div>
      <p className="text-muted-foreground text-xs break-words">
        Sessions get its token as <span className="font-mono">{identity.variables.join(", ")}</span>
        {identity.expiresAt === null ? ", without an end date." : `, until ${identity.expiresAt}.`}
      </p>
      {warning && (
        <p className="flex items-start gap-2 text-xs">
          <TriangleAlert className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden />
          {warning}
        </p>
      )}
    </li>
  );
}

/** Paste, check, save: the save is offered only after a check the token passed, and checks it again itself. */
function TokenForm({ conn, hosts, onSaved }: { conn: Connection; hosts: string[]; onSaved: () => void }) {
  const ids = { host: useId(), token: useId(), variables: useId() };
  const [host, setHost] = useState(hosts[0] ?? "");
  const [token, setToken] = useState("");
  const [variablesText, setVariablesText] = useState(DEFAULT_VARIABLES_TEXT);
  const [checked, setChecked] = useState<AgentTokenCheck>();
  const variables = parseVariables(variablesText);
  const check = useAction(() => post(conn, agentIdentityApi.check, { host, token }), setChecked);
  const save = useAction(
    (names: string[]) => post(conn, agentIdentityApi.save, { host, token, variables: names }),
    () => {
      setToken("");
      setChecked(undefined);
      onSaved();
    },
  );
  const edited = (apply: () => void) => {
    apply();
    setChecked(undefined);
  };

  return (
    <div className="flex flex-col gap-3 rounded-md border p-3">
      <label htmlFor={ids.host} className="flex flex-col gap-1 text-sm">
        GitLab host
        <select
          id={ids.host}
          value={host}
          onChange={(e) => edited(() => setHost(e.target.value))}
          className="border-input bg-card h-9 rounded-md border px-2 text-sm"
        >
          {hosts.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor={ids.token} className="flex flex-col gap-1 text-sm">
        Access token (scope api, role Reporter, with an end date)
        <Input
          id={ids.token}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="glpat-…"
          value={token}
          onChange={(e) => edited(() => setToken(e.target.value))}
        />
      </label>
      <label htmlFor={ids.variables} className="flex flex-col gap-1 text-sm">
        Variables the agent's GitLab tools read the token from
        <Input id={ids.variables} className="font-mono" value={variablesText} onChange={(e) => setVariablesText(e.target.value)} />
      </label>
      {"problem" in variables && <p className="text-destructive text-xs">{variables.problem}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={token.trim() === "" || check.pending} onClick={() => check.run()}>
          Check
        </Button>
        <Button
          disabled={!checked || checked.refusal !== null || !("variables" in variables) || save.pending}
          onClick={() => "variables" in variables && save.run(variables.variables)}
        >
          Save
        </Button>
      </div>
      {checked && <CheckResult check={checked} />}
      {check.error && <p className="text-destructive text-xs break-words">{check.error}</p>}
      {save.error && <p className="text-destructive text-xs break-words">{save.error}</p>}
    </div>
  );
}

function CheckResult({ check }: { check: AgentTokenCheck }) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p>
        {check.refusal === null ? "Agents would write as " : "The token belongs to "}
        <span className="font-medium">@{check.account}</span>
        {check.bot ? " (a bot account)" : ""}, scopes <span className="font-mono">{check.scopes.join(", ") || "none"}</span>,{" "}
        {check.expiresAt === null ? "no end date" : `until ${check.expiresAt}`}.
      </p>
      {check.refusal && <p className="text-destructive text-xs break-words">{check.refusal} Nothing was saved.</p>}
      {check.warnings.map((warning) => (
        <p key={warning} className="flex items-start gap-2 text-xs">
          <TriangleAlert className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden />
          {warning}
        </p>
      ))}
    </div>
  );
}
