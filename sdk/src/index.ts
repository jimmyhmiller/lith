/** Lith extensions run in JavaScriptCore, without Node, a DOM, or shell access.
 * Commands and native views need no HTML. Bundle this module with your extension.
 */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type View =
  | { type: "text"; text: string; style?: "title" | "muted" | "body" }
  | { type: "button"; title: string; command: string; argument?: Json }
  | { type: "input"; label: string; value: string; command: string; placeholder?: string }
  | { type: "column" | "row"; children: View[] }
  | { type: "toggle"; title: string; value: boolean; command: string; argument?: Json }
  | { type: "select"; value: string; options: {label: string; value: string}[]; command: string }
  | { type: "progress"; value: number }
  | { type: "separator" };
export type TaskStatus = {state:"running"; output?:string} | {state:"exited"; exitCode:number};
export interface Disposable { dispose(): void }
export interface Command { id: string; title: string; palette?: boolean; run(argument?: Json): Json | void | Promise<Json | void> }
export type FileEntry = { name: string; path: string; directory: boolean }
export type TextFile = { text: string; revision: string }
export type PaneInfo = { id: string; title: string; kind: "terminal" | "web" | "native" | "html" }
export type WorkspaceInfo = {id: string; directory: string; panes: PaneInfo[]};
export interface PanePlacement {headerColor?:string; bounds?: {x:number; y:number; width:number; height:number}}
/** What the command named by a manifest's "pipe" receives from `lith pipe EXTENSION ARGS...`.
 * Piece 0 has no text: it opens the stream. The sender waits for each reply. If Lith
 * reloads extensions, a piece already handled can come again with the same sequence. */
export interface PipeInput {
  stream: string; sequence: number; args: string[];
  /** Whole lines, unless one is longer than 128 KiB or the input ends without a line break. */
  text: string;
  end: boolean;
}
export interface Panel extends PanePlacement { id: string; title: string; view: View; reveal?: boolean }
export interface ThemeFont { family?: string; size?: number }
export interface Theme {
  id: string; appearance: "dark" | "light"; colors: Record<string, string>; fontSize: number;
  terminalPalette: string[];
  /** Only the metrics the theme sets; see docs/themes.md for defaults. */
  metrics?: Record<string, number>;
  fonts?: { ui?: ThemeFont; terminal?: ThemeFont };
  terminal?: { cursorStyle?: "block" | "bar" | "underline" | "block_hollow"; paddingX?: number; paddingY?: number };
}
export interface InstalledTheme extends Theme { file: string; path: string; current: boolean }
export interface Lith {
  commands: { register(command: Command): Disposable };
  /** With background, a new pane goes beside the others and an existing one stays as it is, without moving the canvas or the keyboard. */
  panels: { show(panel: Panel): void; html(panel: PanePlacement & {arrange?:boolean; flow?:boolean; existingOnly?:boolean; background?:boolean; reveal?:boolean; id: string; title: string; path: string}): void; hide(id:string):void; update(id:string, value:Json):void };
  workspace: { current(): WorkspaceInfo; onDidChange(listener: (event: {previous: WorkspaceInfo | null; current: WorkspaceInfo}) => void): Disposable };
  panes: { onDidChange(listener: (event: {type: "opened" | "closed" | "renamed"; pane: PaneInfo}) => void): Disposable; reveal(id: string): void };
  tasks: { start(executable:string,args?:string[],streaming?:boolean): Promise<string>; send(taskId:string,text:string):Promise<boolean>; status(taskId:string):Promise<TaskStatus>; cancel(taskId:string):Promise<TaskStatus> };
  terminals: { open(title?: string): void };
  files: { list(path?: string): Promise<FileEntry[]>; read(path: string): Promise<TextFile>; write(path: string, text: string, expected: string | null): Promise<TextFile> };
  web: { open(url: string, title?: string): void };
  storage: { get<T extends Json>(key: string, fallback: T): T; set(key: string, value: Json): void };
  notifications: { show(message: string): void };
  theme: {
    current(): Theme; onDidChange(listener: (theme: Theme) => void): Disposable;
    /** Every valid theme in the themes folder, merged with its bases. */
    available(): InstalledTheme[];
    /** Make FILE (a name from available()) the theme. Requires the "theme.select" capability. */
    select(file: string): void;
  };
}
declare global { var lith: Lith }
export const lith: Lith = globalThis.lith;
export const ui = {
  text: (text: string, style: "title" | "muted" | "body" = "body"): View => ({ type: "text", text, style }),
  button: (title: string, command: string, argument?: Json): View => ({ type: "button", title, command, ...(argument === undefined ? {} : { argument }) }),
  input: (label: string, value: string, command: string): View => ({ type: "input", label, value, command }),
  column: (...children: View[]): View => ({ type: "column", children }),
  row: (...children: View[]): View => ({ type: "row", children }),
  toggle: (title: string, value: boolean, command: string, argument?: Json): View => ({type:"toggle",title,value,command,...(argument===undefined?{}:{argument})}),
  select: (value: string, options: {label:string;value:string}[], command: string): View => ({type:"select",value,options,command}),
  progress: (value: number): View => ({type:"progress",value}),
  separator: (): View => ({ type: "separator" }),
};
