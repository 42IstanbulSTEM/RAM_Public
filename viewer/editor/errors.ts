// Errors: find the file and line a traceback or compiler message points to, in the bot's files.

const SOURCE = "py|js|mjs|cjs|ts|go|rs|java|cpp|cc|c|hpp|h";

/** The bot file a path in an error message points to, if it is one of the bot's files. */
function botFile(path: string, files: string[]): string | null {
  const p = path.replace(/\\/g, "/");
  return files.find((f) => p === f || p.endsWith("/" + f)) ?? files.find((f) => p.split("/").pop() === f.split("/").pop()) ?? null;
}

/**
 * Where the error is: the last frame of a Python traceback that is in the bot's files, or the
 * first "file:line" in the bot's files for other languages and compilers.
 */
export function findErrorLine(text: string, files: string[]): { file: string; line: number } | null {
  let found: { file: string; line: number } | null = null;
  for (const m of text.matchAll(/File "([^"]+)", line (\d+)/g)) {
    const file = botFile(m[1]!, files);
    if (file) found = { file, line: Number(m[2]) };
  }
  if (found) return found;
  for (const m of text.matchAll(new RegExp(`([\\w./\\\\-]+\\.(?:${SOURCE})):(\\d+)`, "g"))) {
    const file = botFile(m[1]!, files);
    if (file) return { file, line: Number(m[2]) };
  }
  return null;
}
