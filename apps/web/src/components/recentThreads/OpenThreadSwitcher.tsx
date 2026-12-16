import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  filterSearchableThreads,
  threadSearchRecency,
} from "@t3tools/client-runtime/state/thread-search";
import { effectiveSnoozed, threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { threadRecentUse } from "@t3tools/shared/paletteSearch";
import { useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { useVisibleThreadShells } from "../../state/entities";
import { useEnvironmentIdentities } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import type { SidebarThreadSummary } from "../../types";
import { useUiStateStore } from "../../uiStateStore";
import { useProjectLookups } from "../CommandPaletteLookups";
import { ProjectFavicon } from "../ProjectFavicon";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import {
  RelativeTimeLabel,
  resolveSidebarThreadStatus,
  ThreadTopStatusLabel,
} from "../sidebar/SidebarThreadRow";
import { CommandFooter, CommandListHeading, CommandOverlayPopup } from "../ui/command";
import { Kbd, KbdGroup } from "../ui/kbd";

// Closed popups can stay mounted, so only open ones count.
const MODAL_SELECTOR =
  '[data-slot="dialog-popup"][data-open],[data-slot="alert-dialog-popup"][data-open],[data-slot="sheet-popup"][data-open]';

const NEEDS_YOU: ReadonlySet<ThreadListStatus> = new Set([
  "approval",
  "input",
  "action",
  "request",
  "failed",
  "limited",
]);
const WORKING: ReadonlySet<ThreadListStatus> = new Set(["preparing", "working", "waiting"]);

type Group = "needs-you" | "working" | "recent";
const GROUP_ORDER: ReadonlyArray<Group> = ["needs-you", "working", "recent"];

interface Row {
  readonly key: string;
  readonly thread: SidebarThreadSummary;
  readonly project: EnvironmentProject | null;
  readonly group: Group;
}

function isOpenShortcut(event: globalThis.KeyboardEvent) {
  const mod = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
  return mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "p";
}

/** ⌘P: search the threads that are still open, across every project and environment. */
export function OpenThreadSwitcher() {
  const [open, setOpen] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for ⌘P on the window, an external system.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!isOpenShortcut(event)) return;
      if (isCommandPaletteOpen() || document.querySelector(MODAL_SELECTOR) !== null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen((current) => !current);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  return open ? <OpenThreadList onClose={() => setOpen(false)} /> : null;
}

function OpenThreadList(props: { readonly onClose: () => void }) {
  const gt = useGT();
  const router = useRouter();
  const listId = useId();
  const headingId = useId();
  const [now] = useState(() => new Date().toISOString());
  const [query, setQuery] = useState("");
  const [includeSettled, setIncludeSettled] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const returnFocus = useRef(document.activeElement);
  const threads = useVisibleThreadShells();
  const { projectByKey } = useProjectLookups();
  const environmentLabelById = new Map(
    useEnvironmentIdentities().map((environment) => [environment.environmentId, environment.label]),
  );
  const lastVisitedById = useUiStateStore((state) => state.threadLastVisitedAtById);

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows: Row[] = filterSearchableThreads(threads)
    .filter(
      (thread) =>
        includeSettled ||
        (thread.settledOverride !== "settled" && !effectiveSnoozed(thread, { now })),
    )
    .map((thread) => {
      const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      const project = projectByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null;
      const { status } = resolveSidebarThreadStatus(
        thread,
        resolveThreadLastVisitedAt(thread.lastVisitedAt, lastVisitedById[key]),
        threadWokeAt(thread, { now }),
        gt,
      );
      const group: Group = NEEDS_YOU.has(status)
        ? "needs-you"
        : WORKING.has(status)
          ? "working"
          : "recent";
      return { key, thread, project, group };
    })
    .filter((row) => {
      if (terms.length === 0) return true;
      const haystack = [
        row.thread.title,
        row.project?.title,
        row.thread.branch,
        environmentLabelById.get(row.thread.environmentId),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return terms.every((term) => haystack.includes(term));
    })
    .toSorted(
      (left, right) =>
        GROUP_ORDER.indexOf(left.group) - GROUP_ORDER.indexOf(right.group) ||
        threadRecentUse(threadSearchRecency(right.thread)) -
          threadRecentUse(threadSearchRecency(left.thread)),
    );
  const selected = Math.min(highlight, Math.max(rows.length - 1, 0));

  const close = () => {
    props.onClose();
    if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus();
  };
  const choose = (row: Row | undefined) => {
    if (!row) return;
    props.onClose();
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(row.thread.environmentId, row.thread.id)),
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const count = rows.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (count > 0) {
        setHighlight((selected + (event.key === "ArrowDown" ? 1 : -1) + count) % count);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(rows[selected]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      event.preventDefault();
      setIncludeSettled((current) => !current);
      setHighlight(0);
    }
  };

  const groupLabel = (group: Group) =>
    group === "needs-you" ? gt`Needs you` : group === "working" ? gt`Working` : gt`Recent`;

  return (
    <div
      className="fixed inset-0 z-[130] [-webkit-app-region:no-drag]"
      onPointerDown={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <CommandOverlayPopup onPointerDown={(event) => event.stopPropagation()}>
        <div className="flex min-h-0 flex-col p-2">
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={rows[selected] ? `${listId}-${selected}` : undefined}
            aria-label={gt`Search open threads`}
            placeholder={includeSettled ? gt`Search all threads…` : gt`Search open threads…`}
            className="mb-1 h-9 w-full rounded-sm bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlight(0);
            }}
            onKeyDown={onKeyDown}
          />
          <CommandListHeading id={headingId}>
            {includeSettled ? <T>All threads</T> : <T>Open threads</T>}
            <span className="ms-auto tabular-nums">{rows.length}</span>
          </CommandListHeading>
          <div
            id={listId}
            role="listbox"
            aria-labelledby={headingId}
            className="min-h-0 overflow-y-auto overscroll-contain"
          >
            {rows.length === 0 ? (
              <div className="px-2 py-6 text-center text-muted-foreground text-sm">
                <T>No threads match.</T>
              </div>
            ) : null}
            {rows.map((row, index) => (
              <div key={row.key}>
                {index === 0 || rows[index - 1]?.group !== row.group ? (
                  <div className="px-2 pt-2 pb-1 font-medium text-muted-foreground text-xs">
                    {groupLabel(row.group)}
                  </div>
                ) : null}
                <OpenThreadRow
                  id={`${listId}-${index}`}
                  row={row}
                  now={now}
                  selected={index === selected}
                  environmentLabel={environmentLabelById.get(row.thread.environmentId) ?? null}
                  lastVisitedAt={lastVisitedById[row.key]}
                  onChoose={() => choose(row)}
                />
              </div>
            ))}
          </div>
        </div>
        <CommandFooter>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <KbdGroup>
              <Kbd>↵</Kbd>
              <span>
                <T>Open</T>
              </span>
            </KbdGroup>
            <KbdGroup>
              <Kbd>Tab</Kbd>
              <span>{includeSettled ? <T>Hide settled</T> : <T>Include settled</T>}</span>
            </KbdGroup>
            <KbdGroup>
              <Kbd>Esc</Kbd>
              <span>
                <T>Close</T>
              </span>
            </KbdGroup>
          </div>
        </CommandFooter>
      </CommandOverlayPopup>
    </div>
  );
}

const scrollIntoView = (node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" });

function OpenThreadRow(props: {
  readonly id: string;
  readonly row: Row;
  readonly now: string;
  readonly selected: boolean;
  readonly environmentLabel: string | null;
  readonly lastVisitedAt: string | undefined;
  readonly onChoose: () => void;
}) {
  const { row, selected } = props;
  const { thread, project } = row;
  const gt = useGT();
  const { status, topStatus } = resolveSidebarThreadStatus(
    thread,
    resolveThreadLastVisitedAt(thread.lastVisitedAt, props.lastVisitedAt),
    threadWokeAt(thread, { now: props.now }),
    gt,
  );
  return (
    <div
      id={props.id}
      ref={selected ? scrollIntoView : undefined}
      role="option"
      aria-selected={selected}
      className="flex cursor-default select-none items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground"
      onPointerDown={(event) => event.preventDefault()}
      onClick={props.onChoose}
    >
      {project ? <ProjectFavicon project={project} className="size-4 shrink-0" /> : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex h-5 min-w-0 items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate font-medium">{thread.title}</span>
          <span className="flex shrink-0 items-center text-muted-foreground text-xs tabular-nums">
            {topStatus ? (
              <ThreadTopStatusLabel topStatus={topStatus} status={status} thread={thread} />
            ) : (
              <RelativeTimeLabel timestamp={resolveThreadActivityTimestamp(thread)} />
            )}
          </span>
        </span>
        <span className="flex h-4 min-w-0 items-center gap-1.5 text-secondary-label text-xs">
          {project ? <span className="max-w-[50%] shrink-0 truncate">{project.title}</span> : null}
          {thread.branch ? <span className="min-w-0 truncate">{thread.branch}</span> : null}
          {props.environmentLabel ? (
            <span className="ms-auto shrink-0 truncate">{props.environmentLabel}</span>
          ) : null}
        </span>
      </span>
    </div>
  );
}
