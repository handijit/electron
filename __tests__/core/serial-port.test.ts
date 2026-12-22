import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("electron", async () => {
  const { fakeElectron } = await import("../helpers/core-electron");
  return fakeElectron;
});

import createSerialPortAccess from "../../lib/main/serial-port";
import type { UrlPolicy } from "../../lib/main/url-policy";
import { createSession, paths, resetElectron } from "../helpers/core-electron";

const policy: UrlPolicy = {
  devServerUrl: undefined,
  isTrustedAppUrl: (url) => url.startsWith("app://bundle"),
  isAllowedExternalUrl: () => false,
};
const SCALE = {
  portId: "A1",
  portName: "cu.usbserial-1",
  displayName: "USB Serial",
  vendorId: "1027",
  productId: "24577",
  serialNumber: "FT1",
  usbDriverName: "AppleUSBFTDI",
};
const BUILT_IN = { portId: "B1", portName: "COM1" };
const PLAIN = { portName: "cu.wch", vendorId: "6790", productId: "29987" };

const open = async () => {
  const session = createSession();
  const access = await createSerialPortAccess(session as never, { policy });
  /** The page's `requestPort()`: the id it is given. */
  const request = (ports: object[], url = "app://bundle/") => {
    const callback = vi.fn();
    const event = { preventDefault: vi.fn() };
    session.emit(
      "select-serial-port",
      event,
      ports,
      { getURL: () => url },
      callback
    );
    expect(event.preventDefault).toHaveBeenCalled();
    return callback;
  };
  return { access, request };
};
const choose = async (ports: object[], portId: string) => {
  const opened = await open();
  const asked = opened.access.ask();
  const answer = opened.request(ports);
  await asked;
  await opened.access.choose(portId);
  expect(answer).toHaveBeenCalledWith(portId);
  return opened;
};
const device = (
  values: object,
  deviceType = "serial",
  origin = "app://bundle"
) => ({
  deviceType,
  origin,
  device: values,
});
const SCALE_DEVICE = {
  name: "USB Serial",
  vendor_id: 1027,
  product_id: 24577,
  serial_number: "FT1",
  usb_driver: "AppleUSBFTDI",
};

beforeEach(() => {
  resetElectron();
  paths["userData"] = mkdtempSync(join(tmpdir(), "serial-"));
});

describe("createSerialPortAccess", () => {
  test("should give no port before the user chose one", async () => {
    const { access, request } = await open();
    expect(request([SCALE])).toHaveBeenCalledWith("");
    expect(access.chosen()).toBeNull();
    expect(access.isGranted(device(SCALE_DEVICE))).toBe(false);
  });

  test("should list the ports, give the chosen one and keep it for the next start", async () => {
    const { access, request } = await open();
    const asked = access.ask();
    const answer = request([BUILT_IN, SCALE]);
    expect(await asked).toEqual([BUILT_IN, SCALE]);
    expect(answer).not.toHaveBeenCalled();
    const { portId, ...kept } = SCALE;
    expect(await access.choose(portId)).toEqual(kept);
    expect(answer).toHaveBeenCalledWith("A1");

    const again = await open();
    expect(again.access.chosen()).toEqual(kept);
    // The id is a new one every time, and the adapter may sit in another socket.
    const moved = { ...SCALE, portId: "Z9", portName: "cu.usbserial-7" };
    expect(again.request([BUILT_IN, moved])).toHaveBeenCalledWith("Z9");
    expect(again.request([BUILT_IN])).toHaveBeenCalledWith("");
  });

  test("should let Chromium give only the chosen port without a request", async () => {
    const { access } = await choose([SCALE], "A1");
    expect(access.isGranted(device(SCALE_DEVICE))).toBe(true);
    expect(
      access.isGranted(device({ ...SCALE_DEVICE, serial_number: "FT2" }))
    ).toBe(false);
    expect(access.isGranted(device(SCALE_DEVICE, "usb"))).toBe(false);
    expect(
      access.isGranted(device(SCALE_DEVICE, "serial", "https://evil.example"))
    ).toBe(false);
    expect(access.isGranted(device({ name: "AirPods" }))).toBe(false);
    expect(access.isGranted(device({ vendor_id: "x" }))).toBe(false);
    await access.forget();
    expect(access.isGranted(device(SCALE_DEVICE))).toBe(false);
  });

  test("should know a Windows port by its device instance", async () => {
    const id = "FTDIBUS\\VID_0403+PID_6001+FT1A\\0000";
    const { access } = await choose(
      [{ portId: "W1", portName: "COM4", deviceInstanceId: id }],
      "W1"
    );
    expect(access.isGranted(device({ device_instance_id: id }))).toBe(true);
    expect(access.isGranted(device({ device_instance_id: "other" }))).toBe(
      false
    );
  });

  test("should tell a built-in port and two equal adapters by the name", async () => {
    const builtIn = await choose([BUILT_IN], "B1");
    expect(
      builtIn.request([
        { portId: "B2", portName: "COM2" },
        { portId: "B3", portName: "COM1" },
      ])
    ).toHaveBeenCalledWith("B3");
    expect(
      builtIn.request([{ portId: "B2", portName: "COM2" }])
    ).toHaveBeenCalledWith("");

    const equal = await choose([{ ...PLAIN, portId: "P1" }], "P1");
    const other = { ...PLAIN, portId: "P2", portName: "cu.wch2" };
    expect(
      equal.request([other, { ...PLAIN, portId: "P3" }])
    ).toHaveBeenCalledWith("P3");
    expect(
      equal.request([other, { ...other, portId: "P4", portName: "cu.wch3" }])
    ).toHaveBeenCalledWith("");
  });

  test("should give up when the user picks none, or asks again", async () => {
    const { access, request } = await open();
    const first = access.ask();
    const answer = request([SCALE]);
    await first;
    expect(await access.choose(null)).toBeNull();
    expect(answer).toHaveBeenCalledWith("");
    expect(await access.choose("A1")).toBeNull();

    const replaced = access.ask();
    const last = access.ask();
    expect(await replaced).toEqual([]);
    const older = request([SCALE]);
    const newer = request([SCALE]);
    expect(older).toHaveBeenCalledWith("");
    await last;
    await access.choose("A1");
    expect(newer).toHaveBeenCalledWith("A1");
  });

  test("should refuse another page", async () => {
    const { access, request } = await open();
    void access.ask();
    expect(request([SCALE], "https://evil.example/")).toHaveBeenCalledWith("");
  });
});
