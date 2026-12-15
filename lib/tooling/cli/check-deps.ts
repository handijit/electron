import { builtinModules } from "node:module";
import { dirname, join } from "node:path";

import { fail } from "./system";
import type { System } from "./system";

type Manifest = {
  readonly dependencies?: Readonly<Record<string, string>>;
};

/** What the Electron runtime itself provides: never packaged. */
const RUNTIME = new Set(["electron"]);

/** The house scope, whose packages peer on each other. */
const HOUSE = "@handijitcom/";

/** A package name as npm writes it (a text in a string that only looks like an import is not). */
const PACKAGE_NAME = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/;

/** Node's own modules written without `node:`. */
const BUILTINS = new Set(builtinModules);

// An import of a built file: a from clause, a dynamic import, a require, a bare import statement.
const IMPORT_PATTERN =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;

/** The package of an import (`@scope/name/sub` → `@scope/name`). */
const nameOf = (specifier: string): string => {
  const parts = specifier.split("/");
  return specifier.startsWith("@")
    ? parts.slice(0, 2).join("/")
    : (parts[0] as string);
};

/** The installed package a file belongs to, or null for the program's own files. */
const packageOf = (path: string): string | null => {
  const normal = path.replaceAll("\\", "/");
  const marker = normal.lastIndexOf("/node_modules/");
  return marker === -1
    ? null
    : nameOf(normal.slice(marker + "/node_modules/".length));
};

/**
 * Every package the built main and data processes load (`out/main`, the module graph as Node
 * resolves it from each importing file) must be in the program's production dependencies,
 * directly or through one: electron-builder packages exactly that tree. A peer that only npm put
 * in `node_modules` (a sibling package's own peer) is missing from an installed program, whose
 * data process then dies at start; from inside the project Node finds it anyway.
 */
const checkDeps = (system: System): void => {
  const read = (path: string): Manifest =>
    JSON.parse(system.readText(path)) as Manifest;
  const manifestOf = (name: string): Manifest | null => {
    const path = join(system.cwd, "node_modules", name, "package.json");
    return system.exists(path) ? read(path) : null;
  };

  // What electron-builder packages: the production dependencies and theirs.
  const packaged = new Set<string>();
  const pending = Object.keys(
    read(join(system.cwd, "package.json")).dependencies ?? {}
  );
  while (pending.length > 0) {
    const name = pending.pop() as string;
    if (packaged.has(name)) continue;
    packaged.add(name);
    pending.push(...Object.keys(manifestOf(name)?.dependencies ?? {}));
  }

  const folder = join(system.cwd, "out", "main");
  if (!system.exists(folder))
    fail("check-deps: no out/main; run the build first");
  const queue: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of system.list(directory)) {
      const path = join(directory, entry);
      if (/\.[cm]?js$/.test(entry)) queue.push(path);
      else if (!entry.includes(".")) walk(path);
    }
  };
  walk(folder);
  const seen = new Set<string>();
  const needed = new Map<string, string>();
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const owner = packageOf(file) ?? "out/main";
    for (const match of system.readText(file).matchAll(IMPORT_PATTERN)) {
      const specifier = match[1] as string;
      if (specifier.startsWith(".")) {
        try {
          queue.push(system.resolve(join(dirname(file), specifier)));
        } catch {
          // A text that only looks like an import.
        }
        continue;
      }
      const name = nameOf(specifier);
      if (
        !PACKAGE_NAME.test(name) ||
        specifier.startsWith("node:") ||
        BUILTINS.has(name) ||
        RUNTIME.has(name)
      )
        continue;
      let resolved: string;
      try {
        resolved = system.resolve(specifier, dirname(file));
      } catch {
        // A text that only looks like an import, or a module no build could load either.
        continue;
      }
      if (!needed.has(name)) needed.set(name, owner);
      // The house packages are followed into: they are the ones that peer on each other. A
      // third party's own dependencies are packaged with it.
      if (name.startsWith(HOUSE)) queue.push(resolved);
    }
  }

  const missing = [...needed]
    .filter(([name]) => !packaged.has(name))
    .map(([name, by]) => `${name} (loaded by ${by})`)
    .sort();
  if (missing.length > 0)
    fail(
      `check-deps: the main side loads packages the program does not package; add them to "dependencies":\n  ${missing.join("\n  ")}`
    );
  system.log(
    `check-deps: the ${String(needed.size)} packages the main side loads are all packaged`
  );
};

export { checkDeps };
