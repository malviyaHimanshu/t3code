import { RegistryContext } from "@effect/atom-react";
import { scopeProject, scopeThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { environmentSummaries } from "~/state/presentation";
import { environmentProjects } from "~/state/projects";
import { environmentThreadShells } from "~/state/threads";
import { render } from "../../../test/render";
import { OpenThreadSwitcher } from "./OpenThreadSwitcher";

const ENVIRONMENT_ID = EnvironmentId.make("environment-render");
const PROJECT_ID = ProjectId.make("project-render");
const CODEX = ProviderInstanceId.make("codex");
const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");

const PROJECT = scopeProject(ENVIRONMENT_ID, {
  id: PROJECT_ID,
  title: "render",
  workspaceRoot: "/workspace/render",
  repositoryIdentity: null,
  defaultModelSelection: null,
  projectIcon: { kind: "monogram", text: "R", color: "blue" },
  scripts: [],
  createdAt: "2026-03-17T19:12:28.000Z",
  updatedAt: "2026-03-17T19:12:28.000Z",
});

type ShellInput = Parameters<typeof scopeThreadShell>[1];

function threadShell(name: string, overrides: Partial<ShellInput> = {}) {
  const id = ThreadId.make(name);
  return scopeThreadShell(ENVIRONMENT_ID, {
    id,
    projectId: PROJECT_ID,
    title: `Nominee ${name}`,
    providerInstanceId: CODEX,
    modelSelection: { instanceId: CODEX, model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "main",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: null,
    activeRunId: null,
    status: "completed",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: AT,
    hasActionableProposedPlan: false,
    itemCount: 2,
    visibleItemCount: 2,
    createdAt: AT,
    updatedAt: AT,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: AT,
    deletedAt: null,
    ...overrides,
  });
}

const THREADS = [
  threadShell("settled", { settledOverride: "settled", settledAt: AT }),
  threadShell("snoozed", {
    snoozedAt: AT,
    snoozedUntil: DateTime.makeUnsafe("2099-01-01T00:00:00.000Z"),
  }),
  threadShell("open"),
  threadShell("archived", { archivedAt: AT }),
];

it("lists snoozed and settled threads in their own groups while searching", async () => {
  const atoms: Array<Atom.Atom<unknown>> = [];
  const seed = <A,>(atom: Atom.Atom<A>, value: A) => {
    atoms.push(atom);
    return Atom.initialValue(atom, value);
  };
  const registry = AtomRegistry.make({
    initialValues: [
      seed(environmentThreadShells.visibleThreadShellsAtom, THREADS),
      seed(environmentProjects.projectsAtom, [PROJECT]),
      seed(environmentSummaries.identitiesAtom, [
        { environmentId: ENVIRONMENT_ID, label: "Render scenarios" },
      ]),
    ],
  });
  for (const atom of atoms) registry.mount(atom);
  const rootRoute = createRootRoute({ component: OpenThreadSwitcher });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({ getParentRoute: () => rootRoute, path: "/$environmentId/$threadId" }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  await using stack = new AsyncDisposableStack();
  stack.defer(() => registry.dispose());
  stack.use(
    await render(
      <RegistryContext value={registry}>
        <RouterProvider router={router} />
      </RegistryContext>,
      { router: false },
    ),
  );
  const titles = () =>
    page
      .getByRole("option")
      .elements()
      .map((option) => /Nominee (open|snoozed|settled|archived)/.exec(option.textContent)?.[0]);

  const mod = isMacPlatform(navigator.platform) ? "Meta" : "Control";
  await userEvent.keyboard(`{${mod}>}p{/${mod}}`);
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.poll(titles).toEqual(["Nominee open"]);

  await userEvent.keyboard("{Tab}");
  await expect.poll(titles).toEqual(["Nominee open", "Nominee snoozed", "Nominee settled"]);
  await userEvent.keyboard("{Tab}");
  await expect.poll(titles).toEqual(["Nominee open"]);

  await userEvent.keyboard("nominee");
  await expect.poll(titles).toEqual(["Nominee open", "Nominee snoozed", "Nominee settled"]);
  await expect.element(page.getByText("Snoozed", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Settled", { exact: true })).toBeVisible();

  await userEvent.keyboard("{ArrowDown}{Enter}");
  await expect.poll(() => router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/snoozed`);
});
