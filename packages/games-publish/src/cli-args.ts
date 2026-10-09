export type GlobalCliOptions = {
  token?: string;
  json: boolean;
  command: string;
  args: string[];
};

export function parseCliArgv(argv: string[]): GlobalCliOptions {
  const rest = [...argv];
  let token: string | undefined;
  let json = false;
  while (rest[0]?.startsWith("-")) {
    if (rest[0] === "--json") {
      json = true;
      rest.shift();
      continue;
    }
    if (rest[0] === "--token" && rest[1]) {
      token = rest[1];
      rest.splice(0, 2);
      continue;
    }
    break;
  }
  const [command = "", ...args] = rest;
  return { token, json, command, args };
}
