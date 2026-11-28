import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./browser/chromium";

/** 伺服器端 QEMU 虛擬機 (TCG 軟體模擬,沙盒沒有 KVM) */

const ISO = path.join(DATA_DIR, "iso", "alpine-virt.iso");
const ISO_URL =
  "https://dl-cdn.alpinelinux.org/alpine/v3.20/releases/x86_64/alpine-virt-3.20.3-x86_64.iso";
const DISK_DIR = path.join(DATA_DIR, "vm");
const DISK = path.join(DISK_DIR, "disk.qcow2");

export const VNC_DISPLAY = 1; // 127.0.0.1:5901
export const VNC_PORT = 5900 + VNC_DISPLAY;
export const WS_PORT = 6080;

export type VmState = "stopped" | "starting" | "running" | "error";

export interface VmStatus {
  state: VmState;
  since: number | null;
  error: string | null;
  isoPresent: boolean;
  pid: number | null;
}

interface VmRuntime {
  state: VmState;
  qemu: ChildProcess | null;
  ws: ChildProcess | null;
  since: number | null;
  error: string | null;
}

const g = globalThis as unknown as { __cbVm?: VmRuntime };
const vm: VmRuntime = (g.__cbVm ??= {
  state: "stopped",
  qemu: null,
  ws: null,
  since: null,
  error: null,
});

const alive = (p: ChildProcess | null): p is ChildProcess =>
  !!p && p.exitCode === null && !p.killed;

export function status(): VmStatus {
  return {
    state: alive(vm.qemu) ? "running" : vm.state === "starting" ? "starting" : vm.state === "error" ? "error" : "stopped",
    since: vm.since,
    error: vm.error,
    isoPresent: fs.existsSync(ISO),
    pid: alive(vm.qemu) ? vm.qemu?.pid ?? null : null,
  };
}

async function waitForPort(port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  const net = await import("node:net");
  while (Date.now() < deadline) {
    const ok = await new Promise<boolean>((resolve) => {
      const sock = net.createConnection({ host: "127.0.0.1", port });
      const done = (v: boolean) => {
        sock.removeAllListeners();
        sock.destroy();
        resolve(v);
      };
      sock.once("connect", () => done(true));
      sock.once("error", () => done(false));
      sock.setTimeout(800, () => done(false));
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/** 環境重置後 .data 可能被清空,開機映像缺失時自動重新下載 */
async function ensureIso(): Promise<boolean> {
  if (fs.existsSync(ISO) && fs.statSync(ISO).size > 10_000_000) return true;
  try {
    fs.mkdirSync(path.dirname(ISO), { recursive: true });
    const res = await fetch(ISO_URL, { signal: AbortSignal.timeout(300_000) });
    if (!res.ok) return false;
    const tmp = `${ISO}.part`;
    fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
    if (fs.statSync(tmp).size < 10_000_000) {
      fs.rmSync(tmp, { force: true });
      return false;
    }
    fs.renameSync(tmp, ISO);
    return true;
  } catch {
    return false;
  }
}

export async function start(): Promise<VmStatus> {
  if (alive(vm.qemu)) return status();
  if (vm.state === "starting") return status();

  if (!(await ensureIso())) {
    vm.state = "error";
    vm.error = "無法取得開機映像 (alpine-virt.iso),請檢查網路";
    return status();
  }

  vm.state = "starting";
  vm.error = null;
  fs.mkdirSync(DISK_DIR, { recursive: true });

  try {
    if (!fs.existsSync(DISK)) {
      await new Promise<void>((resolve, reject) => {
        const p = spawn(
          "qemu-img",
          ["create", "-f", "qcow2", DISK, "4G"],
          { stdio: "ignore" },
        );
        p.once("error", reject);
        p.once("exit", (c) => (c === 0 ? resolve() : reject(new Error("qemu-img failed"))));
      });
    }

    const qemu = spawn(
      "qemu-system-x86_64",
      [
        "-m", "768",
        "-smp", "2",
        "-cpu", "max",
        "-cdrom", ISO,
        "-boot", "d",
        "-drive", `file=${DISK},if=virtio,format=qcow2`,
        "-display", "none",
        "-vnc", `127.0.0.1:${VNC_DISPLAY}`,
        "-vga", "std",
        "-netdev", "user,id=n0",
        "-device", "virtio-net-pci,netdev=n0",
        "-device", "virtio-rng-pci",
        "-no-reboot",
      ],
      { stdio: "ignore", detached: false },
    );
    qemu.on("error", (e) => {
      vm.error = e.message;
      vm.state = "error";
    });
    qemu.on("exit", () => {
      vm.qemu = null;
      if (vm.state !== "error") vm.state = "stopped";
      vm.since = null;
      stopWs();
    });
    vm.qemu = qemu;

    const vncUp = await waitForPort(VNC_PORT, 30_000);
    if (!vncUp) throw new Error("QEMU 的 VNC 連接埠沒有起來");

    startWs();
    const wsUp = await waitForPort(WS_PORT, 10_000);
    if (!wsUp) throw new Error("websockify 沒有起來");

    vm.state = "running";
    vm.since = Date.now();
    return status();
  } catch (e) {
    vm.state = "error";
    vm.error = e instanceof Error ? e.message : String(e);
    stopQemu();
    return status();
  }
}

function stopWs() {
  if (alive(vm.ws)) {
    try {
      vm.ws.kill("SIGTERM");
    } catch {
      // ignore
    }
  }
  vm.ws = null;
}

function stopQemu() {
  if (alive(vm.qemu)) {
    try {
      vm.qemu.kill("SIGTERM");
    } catch {
      // ignore
    }
  }
  vm.qemu = null;
}

function startWs() {
  stopWs();
  const ws = spawn(
    "websockify",
    ["127.0.0.1:" + WS_PORT, `127.0.0.1:${VNC_PORT}`],
    { stdio: "ignore" },
  );
  ws.on("error", () => undefined);
  ws.on("exit", () => {
    if (vm.ws === ws) vm.ws = null;
  });
  vm.ws = ws;
}

export function stop(): VmStatus {
  stopQemu();
  stopWs();
  vm.state = "stopped";
  vm.since = null;
  vm.error = null;
  return status();
}
