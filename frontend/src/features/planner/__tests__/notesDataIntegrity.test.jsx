import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Deterministic minimal React + TipTap harness to exercise component hooks & async races in Node Vitest
const testHarness = vi.hoisted(() => {
  const states = [];
  const refs = [];
  const effects = [];
  const callbacks = [];
  let stateIdx = 0;
  let refIdx = 0;
  let effectIdx = 0;
  let cbIdx = 0;

  let editorInstance = null;
  let latestOnUpdate = null;

  return {
    reset() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") eff.cleanup();
      }
      states.length = 0;
      refs.length = 0;
      effects.length = 0;
      callbacks.length = 0;
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      cbIdx = 0;
      editorInstance = null;
      latestOnUpdate = null;
    },
    beginRender() {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      cbIdx = 0;
    },
    useState(initial) {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === "function" ? initial() : initial;
      }
      const setState = (updater) => {
        states[idx] = typeof updater === "function" ? updater(states[idx]) : updater;
      };
      return [states[idx], setState];
    },
    useRef(initial) {
      const idx = refIdx++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
    useCallback(fn, deps) {
      const idx = cbIdx++;
      const prev = callbacks[idx];
      const changed =
        !prev ||
        !deps ||
        !prev.deps ||
        deps.length !== prev.deps.length ||
        deps.some((d, i) => !Object.is(d, prev.deps[i]));
      if (changed) {
        callbacks[idx] = { fn, deps };
      }
      return callbacks[idx].fn;
    },
    useMemo(fn) {
      return fn();
    },
    useEffect(fn, deps) {
      const idx = effectIdx++;
      const prev = effects[idx];
      const changed =
        !prev ||
        !deps ||
        !prev.deps ||
        deps.length !== prev.deps.length ||
        deps.some((d, i) => !Object.is(d, prev.deps[i]));
      effects[idx] = { fn, deps, cleanup: prev?.cleanup, pending: changed };
    },
    flushEffects() {
      for (const eff of effects) {
        if (eff && eff.pending) {
          eff.pending = false;
          if (typeof eff.cleanup === "function") {
            eff.cleanup();
          }
          eff.cleanup = eff.fn();
        }
      }
    },
    cleanupAllEffects() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") {
          eff.cleanup();
          eff.cleanup = null;
        }
      }
    },
    createEditor(config) {
      if (!editorInstance) {
        let html = config.content || "";
        // Intentionally capture the initial onUpdate callback (simulating useEditor stability)
        latestOnUpdate = config.onUpdate;
        editorInstance = {
          isFocused: false,
          getHTML: () => html,
          setContentCalls: [],
          commands: {
            setContent(next) {
              editorInstance.setContentCalls.push(next);
              html = next;
            },
          },
          simulateTyping(nextHtml) {
            html = nextHtml;
            editorInstance.isFocused = true;
            latestOnUpdate?.({ editor: editorInstance });
          },
        };
      }
      return editorInstance;
    },
    getEditor() {
      return editorInstance;
    },
  };
});

const mockNotesService = vi.hoisted(() => ({
  getNotes: vi.fn(),
  createNotes: vi.fn(),
  updateNote: vi.fn(),
  deleteNote: vi.fn(),
}));

vi.mock("react", () => ({
  default: {
    useState: (i) => testHarness.useState(i),
    useRef: (i) => testHarness.useRef(i),
    useCallback: (fn, d) => testHarness.useCallback(fn, d),
    useMemo: (fn) => testHarness.useMemo(fn),
    useEffect: (fn, d) => testHarness.useEffect(fn, d),
  },
  useState: (i) => testHarness.useState(i),
  useRef: (i) => testHarness.useRef(i),
  useCallback: (fn, d) => testHarness.useCallback(fn, d),
  useMemo: (fn) => testHarness.useMemo(fn),
  useEffect: (fn, d) => testHarness.useEffect(fn, d),
}));

vi.mock("@tiptap/react", () => ({
  useEditor: (config) => testHarness.createEditor(config),
  EditorContent: () => null,
}));

vi.mock("@tiptap/starter-kit", () => ({ default: {} }));
vi.mock("@tiptap/extension-image", () => ({ default: {} }));
vi.mock("@tiptap/extension-placeholder", () => ({
  default: { configure: () => ({}) },
}));
const uiMocks = vi.hoisted(() => ({
  Button: function MockButton(props) { return props; },
  Separator: function MockSeparator(props) { return props; },
  Select: function MockSelect(props) { return props; },
  SelectTrigger: function MockSelectTrigger(props) { return props; },
  SelectValue: function MockSelectValue(props) { return props; },
  SelectContent: function MockSelectContent(props) { return props; },
  SelectItem: function MockSelectItem(props) { return props; },
  DropdownMenu: function MockDropdownMenu(props) { return props; },
  DropdownMenuTrigger: function MockDropdownMenuTrigger(props) { return props; },
  DropdownMenuContent: function MockDropdownMenuContent(props) { return props; },
  DropdownMenuItem: function MockDropdownMenuItem(props) { return props; },
  DropdownMenuSeparator: function MockDropdownMenuSeparator(props) { return props; },
  Card: function MockCard(props) { return props; },
  CardContent: function MockCardContent(props) { return props; },
  Badge: function MockBadge(props) { return props; },
  Input: function MockInput(props) { return props; },
}));

vi.mock("@services/notesService.js", () => ({ default: mockNotesService }));
vi.mock("@/components/ui/button.jsx", () => ({ Button: uiMocks.Button }));
vi.mock("@/components/ui/separator.jsx", () => ({ Separator: uiMocks.Separator }));
vi.mock("@/components/ui/select.jsx", () => ({
  Select: uiMocks.Select,
  SelectTrigger: uiMocks.SelectTrigger,
  SelectValue: uiMocks.SelectValue,
  SelectContent: uiMocks.SelectContent,
  SelectItem: uiMocks.SelectItem,
}));
vi.mock("@/components/ui/dropdown-menu.jsx", () => ({
  DropdownMenu: uiMocks.DropdownMenu,
  DropdownMenuTrigger: uiMocks.DropdownMenuTrigger,
  DropdownMenuContent: uiMocks.DropdownMenuContent,
  DropdownMenuItem: uiMocks.DropdownMenuItem,
  DropdownMenuSeparator: uiMocks.DropdownMenuSeparator,
}));
vi.mock("@/components/ui/card.jsx", () => ({
  Card: uiMocks.Card,
  CardContent: uiMocks.CardContent,
}));
vi.mock("@/components/ui/badge.jsx", () => ({ Badge: uiMocks.Badge }));
vi.mock("@/components/ui/input.jsx", () => ({ Input: uiMocks.Input }));

import NoteEditor, { countNoteWords } from "../components/NoteEditor.jsx";
import NotesView from "../components/NotesView.jsx";
import {
  normalizeInitialNoteContent,
  hasMeaningfulNoteContent,
  resolveNoteModalSubmitContent,
} from "../components/NoteModal.jsx";
import { shouldSyncNoteField } from "../../focus/components/notes/Notes.jsx";
import { useNotes } from "../../focus/hooks/useNotes.js";

function findElementByType(node, predicate) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementByType(child, predicate);
      if (found) return found;
    }
    return null;
  }
  if (predicate(node)) return node;
  if (typeof node.type === "function" && node.type.name === "ContextLinkMenu") {
    const rendered = node.type(node.props);
    const foundInSub = findElementByType(rendered, predicate);
    if (foundInSub) return foundInSub;
  }
  if (node.props?.children) {
    return findElementByType(node.props.children, predicate);
  }
  return null;
}

function getTextContent(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getTextContent).join("");
  if (typeof node === "object" && node.props?.children) {
    return getTextContent(node.props.children);
  }
  return "";
}

describe("Batch 1.2A — Notes data integrity", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    testHarness.reset();
    vi.clearAllMocks();
  });

  afterEach(() => {
    testHarness.cleanupAllEffects();
    vi.useRealTimers();
  });

  it("NoteEditor saves the latest edited title when body is edited afterward (no stale title closure)", async () => {
    const onUpdateNote = vi.fn().mockResolvedValue(undefined);
    const note = { _id: "note-1", title: "Initial Title", content: "<p>Start</p>" };

    const renderNoteEditor = (n = note) => {
      testHarness.beginRender();
      const tree = NoteEditor({ note: n, onUpdateNote, onDeleteNote: vi.fn() });
      testHarness.flushEffects();
      return tree;
    };

    const tree = renderNoteEditor();
    const titleInput = findElementByType(
      tree,
      (el) => el.props && typeof el.props.onChange === "function" && "onBlur" in el.props
    );
    expect(titleInput).toBeTruthy();

    // User updates title first
    titleInput.props.onChange({ target: { value: "Edited Title" } });
    renderNoteEditor();

    // Before 1000ms timer fires, user types in TipTap body (which runs the initial onUpdate closure)
    testHarness.getEditor().simulateTyping("<p>Updated body content</p>");

    await vi.advanceTimersByTimeAsync(1000);

    expect(onUpdateNote).toHaveBeenCalledTimes(1);
    expect(onUpdateNote).toHaveBeenCalledWith(
      {
        title: "Edited Title",
        content: "<p>Updated body content</p>",
      },
      "note-1"
    );
  });

  it("NoteEditor flushes pending unsaved edits when unmounted/switched before debounce expires", async () => {
    const onUpdateNote = vi.fn().mockResolvedValue(undefined);
    const note = { _id: "note-1", title: "Draft", content: "<p>Old</p>" };

    testHarness.beginRender();
    const tree = NoteEditor({ note, onUpdateNote, onDeleteNote: vi.fn() });
    testHarness.flushEffects();

    const titleInput = findElementByType(
      tree,
      (el) => el.props && typeof el.props.onChange === "function" && "onBlur" in el.props
    );
    titleInput.props.onChange({ target: { value: "Flushed Title" } });
    testHarness.getEditor().simulateTyping("<p>Flushed body</p>");

    // Unmount immediately before 1000ms timeout completes
    testHarness.cleanupAllEffects();

    expect(onUpdateNote).toHaveBeenCalledTimes(1);
    expect(onUpdateNote).toHaveBeenCalledWith(
      {
        title: "Flushed Title",
        content: "<p>Flushed body</p>",
      },
      "note-1"
    );
  });

  it("NoteModal preserves rich-text HTML formatting and handles plain-text & image-only notes", () => {
    const richHtml =
      '<h2>Architecture</h2><ul><li><strong>Bullet 1</strong></li><li><em>Bullet 2</em></li></ul><blockquote><p>Quote</p></blockquote><pre><code>const x = 1;</code></pre>';

    expect(normalizeInitialNoteContent(richHtml)).toBe(richHtml);
    expect(normalizeInitialNoteContent("Line 1\nLine 2\n\nPara 2")).toBe(
      "<p>Line 1<br />Line 2</p><p>Para 2</p>"
    );

    expect(hasMeaningfulNoteContent("<p></p>")).toBe(false);
    expect(hasMeaningfulNoteContent('<img src="data:image/png;base64,abc" />')).toBe(true);
    expect(hasMeaningfulNoteContent(richHtml)).toBe(true);

    // When only metadata (title/goal/pin) is changed, original HTML is preserved verbatim
    expect(
      resolveNoteModalSubmitContent({
        isContentDirty: false,
        originalContent: richHtml,
        editorHtml: "<p>normalized</p>",
      })
    ).toBe(richHtml);

    // When content is edited in TipTap, rich HTML from the editor is returned
    const updatedRichHtml = "<h2>Architecture</h2><p>Updated <strong>bold</strong></p>";
    expect(
      resolveNoteModalSubmitContent({
        isContentDirty: true,
        originalContent: richHtml,
        editorHtml: updatedRichHtml,
      })
    ).toBe(updatedRichHtml);
  });

  it("Notes.jsx sync guard protects active/in-flight local edits from stale server responses & cursor reset", () => {
    // 1. Switching notes always syncs
    expect(
      shouldSyncNoteField({
        noteId: "n2",
        lastSyncedNoteId: "n1",
        hasPendingLocalChange: false,
        hasInFlightSave: false,
        isFocused: false,
        incomingValue: "<p>Note 2</p>",
        currentLocalValue: "<p>Note 1</p>",
      })
    ).toBe(true);

    // 2. Typing while debounce is pending must NOT overwrite
    expect(
      shouldSyncNoteField({
        noteId: "n1",
        lastSyncedNoteId: "n1",
        hasPendingLocalChange: true,
        hasInFlightSave: false,
        isFocused: true,
        incomingValue: "<p>Hello</p>",
        currentLocalValue: "<p>Hello world</p>",
      })
    ).toBe(false);

    // 3. Typing while an earlier PATCH is in flight (or focused) must NOT overwrite or reset cursor
    expect(
      shouldSyncNoteField({
        noteId: "n1",
        lastSyncedNoteId: "n1",
        hasPendingLocalChange: false,
        hasInFlightSave: true,
        isFocused: true,
        incomingValue: "<p>Hello</p>",
        currentLocalValue: "<p>Hello world</p>",
      })
    ).toBe(false);

    // 4. Same-note external update when idle and clean syncs normally
    expect(
      shouldSyncNoteField({
        noteId: "n1",
        lastSyncedNoteId: "n1",
        hasPendingLocalChange: false,
        hasInFlightSave: false,
        isFocused: false,
        incomingValue: "<p>Synced externally</p>",
        currentLocalValue: "<p>Old</p>",
      })
    ).toBe(true);
  });

  it("useNotes ignores out-of-order stale PATCH resolutions and returns false on failure", async () => {
    let resolveFirst;
    let resolveSecond;
    mockNotesService.getNotes.mockResolvedValue({
      data: [{ _id: "n1", title: "Init", content: "<p>Init</p>" }],
    });
    mockNotesService.updateNote
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveSecond = r; }))
      .mockRejectedValueOnce(new Error("Save failed"));

    const RenderUseNotes = () => {
      testHarness.beginRender();
      const hook = useNotes();
      testHarness.flushEffects();
      return hook;
    };

    let hook = RenderUseNotes();
    await Promise.resolve();
    await Promise.resolve();
    hook = RenderUseNotes();
    expect(hook.notes[0].content).toBe("<p>Init</p>");

    // Fire save #1 (slow) then save #2 (fast)
    const p1 = hook.updateNote("n1", { content: "<p>Stale v1</p>" });
    const p2 = hook.updateNote("n1", { content: "<p>Newer v2</p>" });

    resolveSecond({ success: true });
    await p2;
    hook = RenderUseNotes();
    expect(hook.notes[0].content).toBe("<p>Newer v2</p>");

    // Save #1 resolves late — must NOT revert state back to Stale v1
    resolveFirst({ success: true });
    await p1;
    hook = RenderUseNotes();
    expect(hook.notes[0].content).toBe("<p>Newer v2</p>");

    // Failed save returns false and preserves existing state
    const ok = await hook.updateNote("n1", { content: "<p>Broken</p>" });
    expect(ok).toBe(false);
    hook = RenderUseNotes();
    expect(hook.notes[0].content).toBe("<p>Newer v2</p>");
  });

  it("countNoteWords counts words across rich-text HTML while ignoring empty markup", () => {
    expect(countNoteWords("")).toBe(0);
    expect(countNoteWords("<p></p><p>&nbsp;</p>")).toBe(0);
    expect(countNoteWords("<p>Hello&nbsp;world</p><ul><li>One two three</li></ul>")).toBe(5);
  });

  it("NoteEditor exposes interactive Pin toggle, modern Goal/Task DropdownMenus, and error Retry", async () => {
    const onUpdateNote = vi
      .fn()
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValue(undefined);
    const note = {
      _id: "note-ui",
      title: "Architecture",
      content: "<p>Body text</p>",
      pinned: false,
      goal: { _id: "g1", title: "Goal 1" },
      task: "t1",
    };
    const goals = [
      { _id: "g1", title: "Goal 1" },
      { _id: "g2", title: "Goal 2" },
    ];
    const tasks = [{ _id: "t1", title: "Task 1" }];

    const renderEditor = (n = note) => {
      testHarness.beginRender();
      const tree = NoteEditor({ note: n, goals, tasks, onUpdateNote, onDeleteNote: vi.fn() });
      testHarness.flushEffects();
      return tree;
    };

    let tree = renderEditor();

    const pinBtn = findElementByType(
      tree,
      (el) => el.props?.["aria-label"] === "Pin note"
    );
    expect(pinBtn).toBeTruthy();
    expect(pinBtn.props["aria-pressed"]).toBe(false);

    const goalMenu = findElementByType(
      tree,
      (el) =>
        el.type === uiMocks.DropdownMenu &&
        Boolean(findElementByType(el, (c) => c.props?.["aria-label"] === "Linked goal"))
    );
    const taskMenu = findElementByType(
      tree,
      (el) =>
        el.type === uiMocks.DropdownMenu &&
        Boolean(findElementByType(el, (c) => c.props?.["aria-label"] === "Linked task"))
    );
    const goalTrigger = findElementByType(
      goalMenu,
      (el) => el.type === uiMocks.DropdownMenuTrigger
    );
    const taskTrigger = findElementByType(
      taskMenu,
      (el) => el.type === uiMocks.DropdownMenuTrigger
    );
    expect(getTextContent(goalTrigger)).toContain("Goal 1");
    expect(getTextContent(taskTrigger)).toContain("Task 1");

    const goal2Item = findElementByType(
      goalMenu,
      (el) => el.type === uiMocks.DropdownMenuItem && getTextContent(el).includes("Goal 2")
    );
    expect(goal2Item).toBeTruthy();

    // 1. Failing save transitions to error state with Retry button
    await goal2Item.props.onClick();
    expect(onUpdateNote).toHaveBeenCalledWith({ goal: "g2" }, "note-ui");

    tree = renderEditor();
    const retryBtn = findElementByType(
      tree,
      (el) => el.type === uiMocks.Button && el.props?.children === "Retry"
    );
    expect(retryBtn).toBeTruthy();

    // 2. Clicking Retry invokes onUpdateNote and recovers to saved
    await retryBtn.props.onClick();
    expect(onUpdateNote).toHaveBeenCalledTimes(2);
    expect(onUpdateNote).toHaveBeenLastCalledWith(
      { title: "Architecture", content: "<p>Body text</p>" },
      "note-ui"
    );

    // 3. Clearing linked task via "No task" menu item sends null
    const noTaskItem = findElementByType(
      taskMenu,
      (el) => el.type === uiMocks.DropdownMenuItem && getTextContent(el).includes("No task")
    );
    expect(noTaskItem).toBeTruthy();
    await noTaskItem.props.onClick();
    expect(onUpdateNote).toHaveBeenLastCalledWith({ task: null }, "note-ui");
  });

  it("NotesView filters by All/Pinned and renders shadcn cards & badges with search clear", () => {
    const notes = [
      {
        _id: "n1",
        title: "Pinned Architecture",
        content: "<p>Caching &amp; queue design</p>",
        pinned: true,
        goal: "g1",
        task: "t1",
        updatedAt: "2026-12-16T10:00:00Z",
      },
      {
        _id: "n2",
        title: "Unpinned Scratchpad",
        content: "<p>Draft notes</p>",
        pinned: false,
        updatedAt: "2026-12-15T10:00:00Z",
      },
    ];
    const goals = [{ _id: "g1", title: "Cloud Infrastructure" }];
    const tasks = [{ _id: "t1", title: "Solve 3 medium algorithmic problem sets" }];

    const renderView = (selectedNoteId = "n1") => {
      testHarness.beginRender();
      const tree = NotesView({
        notes,
        goals,
        tasks,
        selectedNoteId,
        onSelectNote: vi.fn(),
        onUpdateNote: vi.fn(),
        onDeleteNote: vi.fn(),
        onOpenCreateNote: vi.fn(),
      });
      testHarness.flushEffects();
      return tree;
    };

    let tree = renderView();
    const pinnedFilterBtn = findElementByType(
      tree,
      (el) =>
        el.type === uiMocks.Button &&
        Array.isArray(el.props?.children) &&
        el.props.children.some((c) => typeof c === "string" && c.includes("Pinned"))
    );
    expect(pinnedFilterBtn).toBeTruthy();

    // Goal & task badges use shadcn Badge inside NotesView list cards
    const goalBadge = findElementByType(
      tree,
      (el) =>
        el.type === uiMocks.Badge &&
        el.props?.variant === "secondary" &&
        Boolean(findElementByType(el, (c) => c.props?.children === "Cloud Infrastructure"))
    );
    expect(goalBadge).toBeTruthy();

    // Switching to Pinned filter hides the unpinned note card
    pinnedFilterBtn.props.onClick();
    tree = renderView();
    expect(
      findElementByType(tree, (el) => el.type === "button" && el.key === "n1")
    ).toBeTruthy();
    expect(
      findElementByType(tree, (el) => el.type === "button" && el.key === "n2")
    ).toBeNull();
  });
});
