import { CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AskedItem } from "@/lib/close-requests";
import { useAction } from "@/lib/use-action";
import { cn } from "@/lib/utils";

/**
 * One item an agent asks to close, in Home's "Needs you" and Plan's "Asks to close" (ADR-306): its title, which opens it in Plan, where it lies,
 * who asks and why in two lines, and "Close" and "Keep open" right there.
 */
export function CloseRequestRow({
  item,
  place,
  asker,
  selected = false,
  onOpen,
  answer,
  onAnswered,
}: {
  item: AskedItem;
  /** Where it lies, `itemPlace`. */
  place: string;
  /** Who asks, `closeRequestAsker`. */
  asker: string;
  /** The item whose panel is open beside the list, in Plan. */
  selected?: boolean;
  onOpen: () => void;
  answer: (close: boolean) => Promise<unknown>;
  onAnswered: () => void;
}) {
  const action = useAction(answer, onAnswered);
  const why = `${asker}: ${item.closeRequest.reason}`;
  return (
    <li aria-current={selected ? "true" : undefined} className={cn("flex flex-col gap-1 rounded-md px-2 py-2", selected && "bg-accent")}>
      <button type="button" onClick={onOpen} className="w-full truncate text-left text-sm font-medium hover:underline" title={item.title}>
        {item.title}
      </button>
      <span className="text-muted-foreground truncate text-xs">{place}</span>
      <span className="text-muted-foreground line-clamp-2 text-xs break-words" title={why}>
        {why}
      </span>
      <span className="flex flex-wrap gap-2 pt-0.5">
        <Button variant="outline" size="sm" onClick={() => action.run(true)} disabled={action.pending}>
          <CheckCheck /> Close
        </Button>
        <Button variant="ghost" size="sm" onClick={() => action.run(false)} disabled={action.pending}>
          Keep open
        </Button>
      </span>
      {action.error && <span className="text-destructive text-xs break-words">{action.error}</span>}
    </li>
  );
}
