// SPDX-License-Identifier: MPL-2.0

import { Compartment, EditorSelection, EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  ReactElement,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { useLatest } from "@digitalis/hooks";
import { Script } from "@digitalis/suite-base/panels/UserScriptEditor/script";
import { useMediaQuery } from "@digitalis/suite-base/ui";
import { DEFAULT_STUDIO_SCRIPT_PREFIX } from "@digitalis/suite-base/util/constants";
import { useTheme } from "@digitalis/theme";

import classes from "./Editor.module.css";
import { EditorMenu } from "./EditorMenu";
import { QuickPick } from "./QuickPick";
import { SearchPanel } from "./SearchPanel";
import { TouchBar } from "./TouchBar";
import { saveScript } from "./codemirror/actions";
import { typesChanged } from "./codemirror/diagnostics";
import { type EditorHost, type Pick, scriptFile } from "./codemirror/host";
import { searchPanelHost } from "./codemirror/searchPanel";
import { scriptEditorSetup } from "./codemirror/setup";
import { scriptEditorTheme } from "./codemirror/theme";
import { closePopups } from "./codemirror/typeInfo";
import { GENERATED_TYPES_PATH } from "./generatedTypesPath";
import { acquireScriptLanguage } from "./scriptLanguage/acquireScriptLanguage";
import type { ScriptLanguage } from "./scriptLanguage/types";
import { useKeyboardInset } from "./useKeyboardInset";

type Props = {
  script?: Script;
  setScriptCode: (code: string) => void;
  autoFormatOnSave: boolean;
  rosLib: string;
  typesLib: string;

  save: (code: string) => void;
  /** Set to what saves the shown script as the editor's own command does, formatting included. */
  saveRef?: RefObject<(() => void) | undefined>;
  setScriptOverride: (script: Script) => void;
};

const ROS_LIB_PATH = "/node_modules/ros/index.d.ts";

const theme = new Compartment();
let editorCount = 0;
let pickCount = 0;

type View = { view: EditorView; language: ScriptLanguage };

const Editor = (props: Props): ReactElement | null => {
  // No script to load
  return props.script ? <CodeEditor {...props} script={props.script} /> : null;
};

function CodeEditor(props: Props & { script: Script }): ReactElement {
  const { script, rosLib, typesLib } = props;
  const latest = useLatest(props);
  const isDark = useTheme().palette.mode === "dark";
  const isTouch = useMediaQuery("(pointer: coarse)");
  const rootRef = useRef<HTMLDivElement>(null);
  const codeRef = useRef<HTMLDivElement>(null);
  const keyboardInset = useKeyboardInset(rootRef);

  const [editor, setEditor] = useState<View>();
  const [state, setState] = useState<EditorState>();
  const [searchElement, setSearchElement] = useState<HTMLElement>();
  const [pick, setPick] = useState<Pick & { id: number }>();
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number }>();

  // The type checker resolves "./types" next to the script. The name can't be that of another
  // file there, whatever the script is called.
  const [ownPath] = useState(() => `${DEFAULT_STUDIO_SCRIPT_PREFIX}script-${++editorCount}.ts`);
  /** Code that the editor has reported and that has yet to come back as the script's. */
  const reported = useRef<string[]>([]);
  /** The other open files with their history, cursor and place, for going back to them. */
  const closedFiles = useRef(
    new Map<string, { state: EditorState; scroll: ReturnType<EditorView["scrollSnapshot"]> }>(),
  );
  const shownFile = useRef<string>(undefined);
  /** The script that is open, maybe below a library. */
  const openScript = useRef<string>(undefined);

  const extensions = useMemo((): Extension => {
    return [
      scriptEditorSetup(),
      searchPanelHost.of(setSearchElement),
      EditorView.updateListener.of((update) => {
        setState(update.state);
        if (update.docChanged && !update.state.readOnly) {
          const code = update.state.doc.toString();
          reported.current.push(code);
          latest.current.setScriptCode(code);
        }
      }),
    ];
  }, [latest]);

  useEffect(() => {
    const { language, release } = acquireScriptLanguage();
    const parent = codeRef.current!;
    const view = new EditorView({ parent, root: parent.ownerDocument });
    setEditor({ view, language });
    const saveRef = latest.current.saveRef;
    if (saveRef) {
      saveRef.current = () => {
        saveScript(view);
      };
    }
    return () => {
      if (saveRef) {
        saveRef.current = undefined;
      }
      view.destroy();
      void language.removeFile(ownPath);
      release();
      setEditor(undefined);
      shownFile.current = undefined;
      openScript.current = undefined;
    };
  }, [latest, ownPath]);

  const isDarkRef = useLatest(isDark);
  useLayoutEffect(() => {
    if (!editor) {
      return;
    }
    const { view, language } = editor;
    const { id, filePath, readOnly, selection } = script;
    // Names can change, and a new script may get the name of a deleted one
    const file = id ?? filePath;
    const code = readOnly && filePath === GENERATED_TYPES_PATH ? typesLib : script.code;

    if (shownFile.current !== file) {
      if (shownFile.current != undefined) {
        closedFiles.current.set(shownFile.current, {
          state: view.state,
          scroll: view.scrollSnapshot(),
        });
      }
      shownFile.current = file;
      if (!readOnly) {
        openScript.current = file;
      }
      reported.current = [];
      const host: EditorHost = {
        save: () => {
          if (openScript.current !== file) {
            return; // Opening another script has saved this one
          }
          const saved =
            shownFile.current === file ? view.state : closedFiles.current.get(file)?.state;
          if (saved) {
            latest.current.save(saved.doc.toString());
          }
        },
        isFormattedOnSave: () => latest.current.autoFormatOnSave,
        openFile: ({ path, from, to }) => {
          void language.getFile(path).then((text) => {
            if (text != undefined) {
              latest.current.setScriptOverride({
                filePath: path,
                code: text,
                readOnly: true,
                selection: { from, to },
              });
            }
          });
        },
        pick: (_view, next) => {
          setPick({ ...next, id: ++pickCount });
        },
      };
      const closed = closedFiles.current.get(file);
      view.setState(
        closed?.state ??
          EditorState.create({
            doc: code,
            extensions: [
              extensions,
              theme.of(scriptEditorTheme({ isDark: isDarkRef.current })),
              scriptFile.of({ path: readOnly ? filePath : ownPath, language, host }),
              EditorState.readOnly.of(readOnly),
              // On a phone this would bring up the keyboard with nothing to type
              readOnly && isTouch ? EditorView.editable.of(false) : [],
            ],
          }),
      );
      setState(view.state);
      view.dispatch({
        effects: [
          theme.reconfigure(scriptEditorTheme({ isDark: isDarkRef.current })),
          typesChanged.of(undefined),
          ...(closed && !selection ? [closed.scroll] : []),
        ],
      });
      if (selection) {
        view.dispatch({
          selection: EditorSelection.range(selection.from, selection.to),
          effects: EditorView.scrollIntoView(selection.from, { y: "center" }),
        });
      }
    }

    // What the editor itself reported comes back here, maybe after more was typed
    const known = reported.current.indexOf(code);
    if (known >= 0) {
      reported.current.splice(0, known + 1);
      return;
    }
    const text = view.state.toText(code);
    if (!text.eq(view.state.doc)) {
      // Changed elsewhere
      reported.current = [];
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        selection: { anchor: Math.min(view.state.selection.main.head, text.length) },
      });
    }
  }, [editor, extensions, isDarkRef, isTouch, latest, ownPath, script, typesLib]);

  useEffect(() => {
    editor?.view.dispatch({ effects: theme.reconfigure(scriptEditorTheme({ isDark })) });
  }, [editor, isDark]);

  useEffect(() => {
    const code = codeRef.current;
    if (!editor || !code || !isTouch) {
      return;
    }
    // The keyboard and the problem above the keys take room from below. They must not cover the
    // line that is edited.
    let height = code.clientHeight;
    const observer = new ResizeObserver(() => {
      const isSmaller = code.clientHeight < height;
      height = code.clientHeight;
      if (isSmaller && editor.view.hasFocus) {
        editor.view.dispatch({
          effects: EditorView.scrollIntoView(editor.view.state.selection.main.head),
        });
      }
    });
    observer.observe(code);
    return () => {
      observer.disconnect();
    };
  }, [editor, isTouch]);

  useEffect(() => {
    if (editor) {
      void editor.language.setFile(ROS_LIB_PATH, rosLib);
      void editor.language.setFile(GENERATED_TYPES_PATH, typesLib);
      editor.view.dispatch({ effects: typesChanged.of(undefined) });
    }
  }, [editor, rosLib, typesLib]);

  return (
    <div ref={rootRef} className={classes.root} style={{ paddingBottom: keyboardInset }}>
      <div
        ref={codeRef}
        className={classes.code}
        onMouseDown={(event) => {
          // A tap on a hint must not take the focus, or the keyboard would close
          if (isTouch && (event.target as Element).closest(".cm-tooltip")) {
            event.preventDefault();
          }
        }}
        onClick={(event) => {
          // A tap closes hints, on them or elsewhere in the code, but not one on their buttons
          if (
            isTouch &&
            editor &&
            (event.target as Element).closest(".cm-tooltip, .cm-content") &&
            !(event.target as Element).closest("li, button, a")
          ) {
            closePopups(editor.view);
          }
        }}
        onContextMenu={(event) => {
          // A long press selects text, with the phone's own menu
          if (!isTouch && editor?.view.contentDOM.contains(event.target as Node) === true) {
            event.preventDefault();
            event.stopPropagation();
            const { view } = editor;
            const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
            const isOnSelection = view.state.selection.ranges.some(
              ({ from, to }) => position != undefined && from <= position && position <= to,
            );
            if (position != undefined && !isOnSelection) {
              view.dispatch({ selection: { anchor: position } });
            }
            setMenuPosition({ top: event.clientY, left: event.clientX });
          }
        }}
      >
        {editor && pick && (
          <QuickPick
            view={editor.view}
            // One list can open the next, which starts afresh
            key={pick.id}
            pick={pick}
            onClose={() => {
              setPick(undefined);
            }}
          />
        )}
      </div>
      {editor && state && (
        <>
          {searchElement &&
            createPortal(<SearchPanel view={editor.view} state={state} />, searchElement)}
          {isTouch && (
            <TouchBar
              view={editor.view}
              state={state}
              isPicking={pick != undefined}
              onClosePick={() => {
                setPick(undefined);
              }}
            />
          )}
          <EditorMenu
            view={editor.view}
            position={menuPosition}
            onClose={() => {
              setMenuPosition(undefined);
            }}
          />
        </>
      )}
    </div>
  );
}

export default Editor;
