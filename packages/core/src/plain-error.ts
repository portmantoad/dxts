// An error whose message is all a user needs, such as a missing install with the command that fixes it. The CLIs
// print it alone, without Node's stack trace; any other error is reported as before.
export class PlainError extends Error {}

export function printPlainErrors(): void {
  process.on('uncaughtException', (e) => {
    console.error(e instanceof PlainError ? e.message : e);
    process.exit(1);
  });
}
