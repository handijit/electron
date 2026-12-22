import type { Session } from "electron";
import { z } from "zod";

import createSettingsStore from "./settings-store";
import type { UrlPolicy } from "./url-policy";

const choiceSchema = z.object({
  portName: z.string(),
  displayName: z.string().optional(),
  vendorId: z.string().optional(),
  productId: z.string().optional(),
  serialNumber: z.string().optional(),
  usbDriverName: z.string().optional(),
  deviceInstanceId: z.string().optional(),
});
// The permission handler names the same facts Chromium's way, numbers as numbers.
const deviceSchema = z.object({
  vendor_id: z.number().transform(String).optional(),
  product_id: z.number().transform(String).optional(),
  serial_number: z.string().optional(),
  usb_driver: z.string().optional(),
  device_instance_id: z.string().optional(),
});
const fileSchema = z.object({ port: choiceSchema.nullable().default(null) });

/** The serial port the user chose, as it is recognized the next time. */
type SerialPortChoice = z.infer<typeof choiceSchema>;

/** A serial port in sight while the user chooses. */
type SerialPortOption = SerialPortChoice & {
  /** What `choose` takes; it names the port until the program ends. */
  readonly portId: string;
};

/** The one serial port of a program (`startApp({ serialPort: true })`, `context.serialPort`). */
type SerialPortAccess = {
  /** The port the user chose on this computer, or `null`. */
  readonly chosen: () => SerialPortChoice | null;
  /**
   * The user is about to choose: the page's next `navigator.serial.requestPort()` waits for
   * `choose` instead of getting the chosen port. Resolves with the ports in sight once the page
   * has asked, and with none when a newer `ask` takes its place.
   */
  readonly ask: () => Promise<readonly SerialPortOption[]>;
  /** Answers the waiting request: a port of the list is kept and given, `null` gives up. */
  readonly choose: (portId: string | null) => Promise<SerialPortChoice | null>;
  /** Forgets the chosen port: the page gets none until the user chooses again. */
  readonly forget: () => Promise<void>;
};

type DeviceDetails = {
  readonly deviceType: string;
  readonly origin: string;
  readonly device: unknown;
};

/** What the session's guards ask of the port. */
type SerialPortGuard = SerialPortAccess & {
  /** Whether Chromium may give a device to the page without asking: only the chosen port. */
  readonly isGranted: (details: DeviceDetails) => boolean;
};

const IDENTITY = [
  "vendorId",
  "productId",
  "serialNumber",
  "usbDriverName",
  "deviceInstanceId",
] as const;
type Identity = Pick<SerialPortChoice, (typeof IDENTITY)[number]>;

const isSameDevice = (port: Identity, device: Identity): boolean =>
  IDENTITY.every((key) => port[key] === device[key]);

/**
 * The chosen port among those in sight. An adapter keeps its identity in another socket, where
 * its port has another name; without one the name decides, also between two equal adapters.
 */
const findChosen = <P extends SerialPortChoice>(
  chosen: SerialPortChoice,
  ports: readonly P[]
): P | undefined => {
  const same = ports.filter((port) => isSameDevice(chosen, port));
  const named = same.find(({ portName }) => portName === chosen.portName);
  const isKnown = IDENTITY.some((key) => chosen[key] !== undefined);
  return named ?? (isKnown && same.length === 1 ? same[0] : undefined);
};

/**
 * Lets the program's own page use one serial port, the one its user chose, and no other device.
 * The choice is kept in `serial-port.json` of `userData`: it belongs to the computer.
 */
const createSerialPortAccess = async (
  session: Session,
  { policy }: { readonly policy: UrlPolicy }
): Promise<SerialPortGuard> => {
  const store = await createSettingsStore({
    schema: fileSchema,
    fileName: "serial-port.json",
  });
  type Waiting = {
    readonly show: (ports: readonly SerialPortOption[]) => void;
    ports: readonly SerialPortOption[];
    answer: ((portId: string) => void) | null;
  };
  let waiting: Waiting | null = null;
  const close = (portId: string): void => {
    waiting?.show([]);
    waiting?.answer?.(portId);
    waiting = null;
  };

  session.on("select-serial-port", (event, ports, contents, callback) => {
    event.preventDefault();
    // An empty id refuses: the page's request fails with `NotFoundError`.
    if (!policy.isTrustedAppUrl(contents.getURL())) {
      callback("");
      return;
    }
    if (waiting === null) {
      const { port } = store.get();
      callback(
        (port === null ? undefined : findChosen(port, ports))?.portId ?? ""
      );
      return;
    }
    waiting.answer?.("");
    waiting.answer = callback;
    waiting.ports = ports.map(({ portId, ...port }) => ({
      ...choiceSchema.parse(port),
      portId,
    }));
    waiting.show(waiting.ports);
  });

  return {
    chosen: () => store.get().port,
    ask: () => {
      close("");
      return new Promise((resolve) => {
        waiting = { show: resolve, ports: [], answer: null };
      });
    },
    choose: async (portId) => {
      const found = waiting?.ports.find((port) => port.portId === portId);
      if (found !== undefined)
        await store.set({ port: choiceSchema.parse(found) });
      close(found?.portId ?? "");
      return store.get().port;
    },
    forget: async () => {
      await store.set({ port: null });
    },
    isGranted: ({ device, deviceType, origin }) => {
      const { port } = store.get();
      if (
        port === null ||
        deviceType !== "serial" ||
        !policy.isTrustedAppUrl(origin)
      )
        return false;
      const known = deviceSchema.safeParse(device).data;
      if (known?.device_instance_id !== undefined)
        return known.device_instance_id === port.deviceInstanceId;
      // A device without an identity is given through a request alone.
      return (
        known?.vendor_id !== undefined &&
        isSameDevice(port, {
          vendorId: known.vendor_id,
          productId: known.product_id,
          serialNumber: known.serial_number,
          usbDriverName: known.usb_driver,
        })
      );
    },
  };
};

export type { SerialPortAccess, SerialPortChoice, SerialPortOption };
export type { SerialPortGuard };
export default createSerialPortAccess;
