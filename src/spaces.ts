// Spaces: one click recomposes the tile canvas for the job at hand.
// A Space is just a preset of which tiles are open; the current Space is derived from
// the layout, so opening tiles by hand never fights it.
import { getState, setState, useStore } from "./store";
import { t } from "./i18n";
import { currentEdition, useEdition, type Edition } from "./editions";
import { setLearn, useLearn } from "./learning/state";

export type SpaceId = "code" | "build" | "test" | "console" | "learn";

export const SPACES: { id: SpaceId; label: string; icon: string; hint: string }[] = [
  { id: "code", label: t("space.code"), icon: "code", hint: t("space.code.hint") },
  { id: "build", label: t("space.build"), icon: "tools", hint: t("space.build.hint") },
  { id: "test", label: t("space.test"), icon: "beaker", hint: t("space.test.hint") },
  { id: "console", label: t("space.console"), icon: "terminal", hint: t("space.console.hint") },
  { id: "learn", label: t("learn.space"), icon: "mortar-board", hint: t("learn.space.hint") },
];

const BUILD_TOOLS = ["java.build", "rust.cargo", "cpp.build", "dotnet.tools", "go.tools", "web.scripts", "python.env"];
const TEST_TOOLS = ["java.tests", "python.tests", "go.tools", "rust.cargo", "dotnet.tools", "web.scripts"];

const first = (ed: Edition, list: string[]) => list.find((t) => ed.tools.includes(t)) ?? null;

function preset(id: SpaceId, ed: Edition) {
  switch (id) {
    case "code":
    case "learn":
      return { rightTool: null, panelOpen: false, panel: getState().panel };
    case "build":
      return { rightTool: first(ed, BUILD_TOOLS), panelOpen: true, panel: "output" as const };
    case "test":
      return { rightTool: first(ed, TEST_TOOLS), panelOpen: true, panel: "output" as const };
    case "console":
      return { rightTool: null, panelOpen: true, panel: "terminal" as const };
  }
}

export function enterSpace(id: SpaceId) {
  // Learn swaps the centre for lessons and leaves the tile layout as it was.
  setLearn({ open: id === "learn" });
  if (id === "learn") return;
  const p = preset(id, currentEdition());
  setState({ rightTool: p.rightTool, panelOpen: p.panelOpen, panel: p.panel });
}

/** The Space whose preset matches the current layout, or null for a custom layout. */
export function useCurrentSpace(): SpaceId | null {
  const ed = useEdition();
  const rightTool = useStore((s) => s.rightTool);
  const panelOpen = useStore((s) => s.panelOpen);
  const panel = useStore((s) => s.panel);
  const learning = useLearn((s) => s.open);
  if (learning) return "learn";
  for (const sp of SPACES) {
    if (sp.id === "learn") continue;
    const p = preset(sp.id, ed);
    if (p.rightTool === rightTool && p.panelOpen === panelOpen && (!panelOpen || p.panel === panel)) return sp.id;
  }
  return null;
}
