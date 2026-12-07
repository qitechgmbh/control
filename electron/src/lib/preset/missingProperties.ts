/**
 * Helpers to detect properties a stored preset does not contain, e.g. because
 * the preset was saved by an older version before the property existed.
 */

export type PropertyPath = string[];

export type MissingProperty = {
  path: PropertyPath;
  /** Machine default substituted for the missing value, if known. */
  defaultValue: unknown;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Paths of all defined leaf values (arrays count as leaves). */
function collectLeafPaths(
  value: unknown,
  prefix: PropertyPath,
  out: Map<string, PropertyPath>,
) {
  if (!isPlainObject(value)) {
    if (value !== undefined && prefix.length > 0) {
      out.set(prefix.join("."), prefix);
    }
    return;
  }

  for (const [key, child] of Object.entries(value)) {
    collectLeafPaths(child, [...prefix, key], out);
  }
}

function getAtPath(value: unknown, path: PropertyPath): unknown {
  let current = value;
  for (const key of path) {
    if (!isPlainObject(current)) {
      return undefined;
    }
    current = current[key];
  }
  return current;
}

/**
 * Lists every property the machine knows (from its current or default state)
 * that the preset data does not contain.
 */
export function findMissingProperties(
  data: unknown,
  currentState: unknown,
  defaultState: unknown,
): MissingProperty[] {
  const known = new Map<string, PropertyPath>();
  collectLeafPaths(defaultState, [], known);
  collectLeafPaths(currentState, [], known);

  return [...known.values()]
    .filter((path) => getAtPath(data, path) === undefined)
    .map((path) => ({ path, defaultValue: getAtPath(defaultState, path) }));
}

/** Deep-merges `data` over `defaults`: values in `data` always win. */
export function fillMissingProperties<T>(
  data: T | undefined,
  defaults: T | undefined,
): T | undefined {
  if (defaults === undefined) {
    return data;
  }
  if (data === undefined) {
    return defaults;
  }
  if (!isPlainObject(data) || !isPlainObject(defaults)) {
    return data;
  }

  const result: Record<string, unknown> = { ...defaults };
  for (const [key, value] of Object.entries(data)) {
    result[key] =
      value === undefined
        ? defaults[key]
        : fillMissingProperties(value, defaults[key]);
  }
  return result as T;
}

const humanize = (key: string) =>
  key
    .replace(/_state$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());

/** e.g. ["puller_state", "target_speed"] -> "Puller › Target Speed" */
export const formatPropertyPath = (path: PropertyPath) =>
  path.map(humanize).join(" › ");

export function formatDefaultValue(value: unknown): string {
  if (value === undefined) {
    return "Machine fallback";
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? `${value}` : value.toFixed(2);
  }
  if (typeof value === "boolean") {
    return value ? "On" : "Off";
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}
