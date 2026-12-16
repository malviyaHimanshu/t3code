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
import { useEffect, useState } from "react";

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
import { CommandPaletteContent } from "../CommandPaletteContent";
import {
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandGroup,
  CommandGroupLabel,
  CommandItem,
  CommandList,
} from "../ui/command";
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

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <OpenThreadDialog onClose={() => setOpen(false)} />
    </CommandDialog>
  );
}

function OpenThreadDialog(props: { readonly onClose: () => void }) {
  const gt = useGT();
  return (
    <CommandDialogPopup
      aria-label={gt`Search open threads`}
      className="overflow-hidden"
      onBackdropPointerDown={props.onClose}
    >
      <OpenThreadList onClose={props.onClose} />
    </CommandDialogPopup>
  );
}

function OpenThreadList(props: { readonly onClose: () => void }) {
  const gt = useGT();
  const router = useRouter();
  const [now] = useState(() => new Date().toISOString());
  const [query, setQuery] = useState("");
  const [includeSettled, setIncludeSettled] = useState(false);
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
  const groups = GROUP_ORDER.map((group) => ({
    group,
    rows: rows.filter((row) => row.group === group),
  })).filter((entry) => entry.rows.length > 0);

  const choose = (row: Row) => {
    props.onClose();
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(row.thread.environmentId, row.thread.id)),
    });
  };
  const groupLabel = (group: Group) =>
    group === "needs-you" ? gt`Needs you` : group === "working" ? gt`Working` : gt`Recent`;

  return (
    <CommandPaletteContent
      aria-label={gt`Search open threads`}
      mode="none"
      items={rows.map((row) => row.key)}
      value={query}
      onValueChange={(next) => setQuery(next)}
      footerActionLabel={<T>Open</T>}
      footerTrailing={
        <KbdGroup>
          <Kbd>Tab</Kbd>
          <span>{includeSettled ? <T>Hide settled</T> : <T>Include settled</T>}</span>
        </KbdGroup>
      }
      inputProps={{
        placeholder: includeSettled ? gt`Search all threads…` : gt`Search open threads…`,
        onKeyDown: (event) => {
          if (event.key !== "Tab") return;
          event.preventDefault();
          setIncludeSettled((current) => !current);
        },
      }}
    >
      {groups.length === 0 ? (
        <div className="py-10 text-center text-sm text-muted-foreground">
          <T>No threads match.</T>
        </div>
      ) : (
        <CommandList>
          {groups.map((entry) => (
            <CommandGroup items={entry.rows} key={entry.group}>
              <CommandGroupLabel>{groupLabel(entry.group)}</CommandGroupLabel>
              <CommandCollection>
                {(row: Row) => (
                  <CommandItem key={row.key} value={row.key} onClick={() => choose(row)}>
                    <OpenThreadRow
                      row={row}
                      now={now}
                      environmentLabel={environmentLabelById.get(row.thread.environmentId) ?? null}
                      lastVisitedAt={lastVisitedById[row.key]}
                    />
                  </CommandItem>
                )}
              </CommandCollection>
            </CommandGroup>
          ))}
        </CommandList>
      )}
    </CommandPaletteContent>
  );
}

function OpenThreadRow(props: {
  readonly row: Row;
  readonly now: string;
  readonly environmentLabel: string | null;
  readonly lastVisitedAt: string | undefined;
}) {
  const { thread, project } = props.row;
  const gt = useGT();
  const { status, topStatus } = resolveSidebarThreadStatus(
    thread,
    resolveThreadLastVisitedAt(thread.lastVisitedAt, props.lastVisitedAt),
    threadWokeAt(thread, { now: props.now }),
    gt,
  );
  return (
    <>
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
    </>
  );
}
