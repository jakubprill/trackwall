import { agentIdentityApi, type WorkspaceSettings } from "@trackwall/protocol";
import { PathForm } from "@/components/PathForm";
import { post } from "@/lib/api";
import type { Connection } from "@/lib/connection";
import type { RemoteHandle } from "@/lib/use-remote";
import { SettingsRead } from "./SettingsRead.tsx";

/**
 * The signature agents end what they write on a repo host with (ADR-309), so a reader there sees an agent wrote it and who
 * asked. It works on GitHub and without an agent account too, where agents still write as the user.
 */
export function AgentSignatureSurface({ conn, settings }: { conn: Connection; settings: RemoteHandle<WorkspaceSettings> }) {
  async function save(signature: string | null) {
    await post(conn, agentIdentityApi.setSignature, { signature });
    settings.reload();
  }

  const data = settings.data;
  return (
    <div className="flex flex-col gap-4 p-4">
      <p className="text-muted-foreground text-sm">
        Agents end every comment, reply, review and merge request description they write on GitLab or GitHub with this line, from their next
        start. It tells a reader an agent wrote it, also where agents still write as you. Trackwall asks the agent to add it; it does not
        change what the agent sends.
      </p>
      <SettingsRead settings={settings} />
      {data && (
        <PathForm
          key={data.agentSignature ?? ""}
          label="Signature"
          placeholder="🤖 AI review · requested by @you"
          configKey="agentSignature"
          initialPath={data.agentSignature ?? ""}
          configFile={data.configFile}
          folder={false}
          save={(text) => save(text.trim() === "" ? null : text)}
          resetLabel="No signature"
          reset={data.agentSignature === null && !data.agentSignatureProblem ? undefined : () => save(null)}
        />
      )}
      {data?.agentSignatureProblem && <p className="text-destructive text-xs break-words">{data.agentSignatureProblem}</p>}
    </div>
  );
}
