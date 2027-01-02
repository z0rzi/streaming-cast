import { existsSync, readdirSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";

/** What mpv tells by itself. */
export type MpvEvent = {
  event: string;
  playlist_entry_id?: number;
  reason?: string;
  file_error?: string;
  /** Of a line of mpv's log. */
  text?: string;
  args?: string[];
  /** Of a property observed. */
  name?: string;
  data?: unknown;
};
type Reply = { error?: string; data?: unknown };
type Message = Reply & Partial<MpvEvent> & { request_id?: number };

/** Seconds left to mpv to answer a command. */
const ANSWERS_WITHIN = 15;
const NO_ANSWER = `no answer in ${ANSWERS_WITHIN} s`;
/** Seconds left to mpv to exit by itself, before it is killed. */
const EXITS_WITHIN = 3;
// Pressed by the receiver alone, as mpv takes several commands at once from a key only.
const AT_ONCE_KEY = "Ctrl+Alt+Shift+F12";

/**
 * Without a display, mpv plays the sound alone. A shell opened over SSH or in an old tmux session does
 * not name the desktop's: find it. None at all is fine too, as mpv can draw without a desktop.
 */
export function displayFor(env: Record<string, string | undefined>, files = readdirSync): Record<string, string> {
  if (env.WAYLAND_DISPLAY || env.DISPLAY || !env.XDG_RUNTIME_DIR) return {};
  try {
    const socket = files(env.XDG_RUNTIME_DIR).find((name) => /^wayland-\d+$/.test(name));
    return socket ? { WAYLAND_DISPLAY: socket } : {};
  } catch {
    return {};
  }
}

/** The process of one mpv, and what is said to it and by it, over its JSON IPC socket. */
export class Mpv {
  private socket: Socket | null = null;
  private nextId = 1;
  private pending = new Map<number, (r: Reply) => void>();
  private proc: Bun.Subprocess | null = null;
  /** It was told to close. */
  private closed = false;
  /** It has gone, or is going. */
  private quitting = false;
  /** It left a command without an answer, and has said nothing since. */
  private hangs = false;
  private exiting: Promise<number | "killed" | undefined> | null = null;

  /** Called for each event, in the order mpv tells them. */
  onEvent = (_event: MpvEvent) => {};
  /** Called when mpv has gone, whoever closed it. The commands left without an answer have failed. */
  onClosed = () => {};

  constructor(private socketPath: string) {}

  /** It takes commands. */
  get running() {
    return this.socket !== null;
  }

  /** It was told to close, has gone, or is going: it is not to be started again. */
  get over() {
    return this.closed || this.quitting;
  }

  /** Resolves once it takes commands. */
  async start(args: string[]) {
    rmSync(this.socketPath, { force: true });
    const proc = Bun.spawn(["mpv", `--input-ipc-server=${this.socketPath}`, ...args], {
      env: { ...process.env, ...displayFor(process.env) },
      stdout: "inherit",
      stderr: "inherit",
    });
    this.proc = proc;
    for (let i = 0; i < 100 && !existsSync(this.socketPath); i++) {
      if (proc.exitCode !== null || proc.signalCode) throw new Error(`mpv exited with ${proc.signalCode ?? `code ${proc.exitCode}`}`);
      await Bun.sleep(100);
    }
    const socket = connect(this.socketPath);
    await new Promise<void>((resolve, reject) => socket.once("connect", resolve).once("error", reject));

    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) if (line) this.onMessage(JSON.parse(line));
    });
    socket.on("error", () => {});
    socket.on("close", () => this.reset());
    this.socket = socket;
  }

  /** Gives what mpv answers. Fails when it refuses, has gone, or does not answer in time. */
  command(...command: unknown[]): Promise<unknown> {
    if (!this.socket) return Promise.reject(new Error("mpv is not running"));
    const what = command.slice(0, 2).join(" ").trim();
    // Each command of a series would wait as long again.
    if (this.hangs) return Promise.reject(new Error(`mpv ${what}: ${NO_ANSWER}`));
    const request_id = this.nextId++;
    const reply = this.reply(request_id, what);
    this.socket.write(JSON.stringify({ command, request_id }) + "\n");
    return reply;
  }

  /**
   * Has several commands, written as in mpv's input.conf, reach mpv at once, and resolves once they are
   * done. Whether each one worked is not known. `what` names them in an error.
   */
  async commandsAtOnce(what: string, commands: string[]) {
    const id = this.nextId++;
    const done = this.reply(id, what);
    await Promise.all([
      this.command("keybind", AT_ONCE_KEY, [...commands, `script-message cast-done ${id}`].join("; ")),
      this.command("keypress", AT_ONCE_KEY),
      done,
    ]);
  }

  /** Resolves once mpv has exited. */
  async close() {
    this.closed = true;
    this.proc?.kill();
    await this.exitOrKill();
    rmSync(this.socketPath, { force: true });
  }

  /** Whether the owner closed mpv, with a key or its window. Not so when it runs, crashed or was told to close. */
  async closedByOwner(): Promise<boolean> {
    // mpv tells that it quits after what fails because of it: let it come.
    await this.command("get_property", "pid").catch(() => {});
    if (!this.quitting || this.closed) return false;
    const exit = await this.exitOrKill();
    return exit === 0 || exit === "killed";
  }

  /** Waits for an mpv that is going, and kills it if it hangs. Gives its exit code, unless it was killed. */
  private exitOrKill() {
    return (this.exiting ??= this.waitOrKill());
  }

  private async waitOrKill() {
    const { proc } = this;
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      proc?.kill("SIGKILL");
    }, EXITS_WITHIN * 1000);
    const code = await proc?.exited;
    clearTimeout(timer);
    return killed ? "killed" : code;
  }

  private reply(id: number, what: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.socket) return reject(new Error("mpv is not running"));
      const timer = setTimeout(() => {
        this.hangs = true;
        // Whatever it says to this, once it can, tells that it no longer hangs.
        this.socket?.write(JSON.stringify({ command: ["get_property", "pid"] }) + "\n");
        this.settleReply(id, { error: NO_ANSWER });
      }, ANSWERS_WITHIN * 1000);
      this.pending.set(id, (r) => {
        clearTimeout(timer);
        if (r.error === "success") resolve(r.data);
        else reject(new Error(`mpv ${what}: ${r.error}`));
      });
    });
  }

  private settleReply(id: number, r: Reply) {
    this.pending.get(id)?.(r);
    this.pending.delete(id);
  }

  private onMessage(m: Message) {
    this.hangs = false;
    if (!m.event) {
      if (m.request_id) this.settleReply(m.request_id, m);
    } else if (m.event === "client-message" && m.args?.[0] === "cast-done") this.settleReply(Number(m.args[1]), { error: "success" });
    else {
      if (m.event === "end-file" && m.reason === "quit") this.quitting = true;
      this.onEvent(m as MpvEvent);
    }
  }

  /** mpv was closed. */
  private reset() {
    this.socket = null;
    this.quitting = true;
    for (const reply of this.pending.values()) reply({ error: "mpv was closed" });
    this.pending.clear();
    rmSync(this.socketPath, { force: true });
    // One that its owner quit can hang before it releases the screen.
    this.exitOrKill();
    this.onClosed();
  }
}
