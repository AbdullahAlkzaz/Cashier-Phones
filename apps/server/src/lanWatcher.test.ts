import type http from "node:http";
import type os from "node:os";
import { describe, expect, it } from "vitest";
import { findLanHost, findLanHosts, isVirtualInterfaceName } from "./config.js";
import { planLanChanges, startLanWatcher, type LanBinding } from "./lanWatcher.js";

type Ifaces = ReturnType<typeof os.networkInterfaces>;
const nic = (address: string) => [
  { address, family: "IPv4", internal: false, netmask: "255.255.255.0", mac: "", cidr: null },
];

describe("findLanHosts", () => {
  it("prefers real adapters over VM/WSL/VPN ones", () => {
    const ifaces = {
      "vEthernet (WSL)": nic("172.20.48.1"),
      "VirtualBox Host-Only Network": nic("192.168.56.1"),
      "Wi-Fi": nic("192.168.0.15"),
    } as unknown as Ifaces;
    expect(findLanHosts(ifaces)).toEqual(["192.168.0.15"]);
    expect(findLanHost(ifaces)).toBe("192.168.0.15");
  });

  it("falls back to a virtual adapter when it is the only private address", () => {
    const ifaces = { "vEthernet (WSL)": nic("172.20.48.1") } as unknown as Ifaces;
    expect(findLanHost(ifaces)).toBe("172.20.48.1");
  });

  it("recognises virtual names but not plain Ethernet/Wi-Fi", () => {
    expect(isVirtualInterfaceName("vEthernet (Default Switch)")).toBe(true);
    expect(isVirtualInterfaceName("docker0")).toBe(true);
    expect(isVirtualInterfaceName("Ethernet 2")).toBe(false);
    expect(isVirtualInterfaceName("Wi-Fi")).toBe(false);
  });
});

describe("planLanChanges", () => {
  it("adds new addresses and removes stale extras but never the primary", () => {
    expect(planLanChanges(["192.168.0.9"], ["192.168.1.2", "10.0.0.5"], "192.168.1.2")).toEqual({
      add: ["192.168.0.9"],
      remove: ["10.0.0.5"],
    });
  });
  it("does nothing when already bound", () => {
    expect(planLanChanges(["192.168.1.2"], ["192.168.1.2"], "192.168.1.2")).toEqual({
      add: [],
      remove: [],
    });
  });
});

describe("startLanWatcher", () => {
  function setup() {
    const listeners: LanBinding[] = [{ host: "192.168.1.2", port: 4800 }];
    let hosts = ["192.168.1.2"];
    const opened: string[] = [];
    const closed: string[] = [];
    const failing = new Set<string>();
    const watcher = startLanWatcher({
      port: 4800,
      primary: "192.168.1.2",
      listeners,
      getHosts: () => hosts,
      intervalMs: 3_600_000,
      listen: async (host) => {
        if (failing.has(host)) throw Object.assign(new Error("x"), { code: "EADDRNOTAVAIL" });
        opened.push(host);
        return { close: (cb: () => void) => (closed.push(host), cb()) } as unknown as http.Server;
      },
    });
    return { watcher, listeners, opened, closed, failing, setHosts: (h: string[]) => (hosts = h) };
  }

  it("binds the new address when the LAN changes and drops it when it goes away", async () => {
    const t = setup();
    t.setHosts(["192.168.0.9"]);
    await t.watcher.tick();
    expect(t.listeners.map((l) => l.host)).toEqual(["192.168.1.2", "192.168.0.9"]);
    expect(t.opened).toEqual(["192.168.0.9"]);

    t.setHosts([]); // network down
    await t.watcher.tick();
    expect(t.listeners.map((l) => l.host)).toEqual(["192.168.1.2"]);
    expect(t.closed).toEqual(["192.168.0.9"]);
    await t.watcher.stop();
  });

  it("retries on the next pass when binding fails and closes extras on stop", async () => {
    const t = setup();
    t.failing.add("10.0.0.7");
    t.setHosts(["10.0.0.7"]);
    await t.watcher.tick();
    expect(t.listeners).toHaveLength(1);
    t.failing.clear();
    await t.watcher.tick();
    expect(t.listeners.map((l) => l.host)).toContain("10.0.0.7");
    await t.watcher.stop();
    expect(t.closed).toEqual(["10.0.0.7"]);
  });
});
