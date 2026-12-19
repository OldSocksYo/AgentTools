import type { SkillPage, StatusFilter } from "./types";

export type InboxItem = {
  id: string;
  label: string;
  count: number;
};

const ITEMS: { id: StatusFilter; label: string }[] = [
  { id: "notInstalled", label: "未安装" },
  { id: "modified", label: "有改动" },
  { id: "upgradable", label: "可升级" },
  { id: "localOnly", label: "未入库" },
];

function countNames(page: SkillPage | null, source: string): number {
  const names = new Set<string>();
  for (const agent of page?.agents ?? []) {
    for (const slot of agent.slots) {
      for (const group of slot.groups) {
        if (group.source !== source) {
          continue;
        }
        for (const skill of group.skills) {
          if (source === "localOnly" && skill.ignored) {
            continue;
          }
          names.add(skill.name);
        }
      }
    }
  }
  return names.size;
}

/** Unique skill names that still need a decision, across every registered Agent. */
export function skillInboxItems(page: SkillPage | null): InboxItem[] {
  return ITEMS.map((item) => ({ ...item, count: countNames(page, item.id) })).filter(
    (item) => item.count > 0,
  );
}

type Props = {
  items: InboxItem[];
  active: string;
  fillCount: number;
  busy: boolean;
  onPick: (id: string) => void;
  onFill?: () => void;
  onOpenInbox?: () => void;
  inboxOpen?: boolean;
};

export default function InboxBar(props: Props) {
  if (props.items.length === 0 && !(props.fillCount > 0 && props.onFill)) {
    return null;
  }

  return (
    <div className="inbox-bar" aria-label="待办">
      <span className="inbox-bar-label">这台电脑</span>
      {props.items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={props.active === item.id ? "todo-chip current" : "todo-chip"}
          onClick={() => props.onPick(item.id)}
        >
          {item.label} {item.count}
        </button>
      ))}
      {props.onOpenInbox && props.items.length > 0 ? (
        <button
          type="button"
          className={props.inboxOpen ? "todo-chip current" : "todo-chip"}
          aria-pressed={Boolean(props.inboxOpen)}
          onClick={props.onOpenInbox}
        >
          全部待办
        </button>
      ) : null}
      {props.fillCount > 0 && props.onFill ? (
        <button
          type="button"
          className="btn primary compact"
          disabled={props.busy}
          onClick={props.onFill}
        >
          补齐这台电脑 {props.fillCount}
        </button>
      ) : null}
    </div>
  );
}
