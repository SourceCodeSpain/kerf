import type { Readable, Writable } from "node:stream";

/**
 * JSON-RPC over a stream with Content-Length headers: the Language Server
 * Protocol's transport. Small enough to keep Kerf free of an LSP library.
 */

export type Message = {
  jsonrpc: "2.0";
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
};

export function listen(input: Readable, onMessage: (m: Message) => void): void {
  let buffer = Buffer.alloc(0);
  input.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) return;
      const header = buffer.subarray(0, headerEnd).toString("ascii");
      const length = Number(/Content-Length: *(\d+)/i.exec(header)?.[1]);
      if (!Number.isFinite(length)) {
        buffer = buffer.subarray(headerEnd + 4);
        continue;
      }
      if (buffer.length < headerEnd + 4 + length) return;
      const body = buffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString("utf8");
      buffer = buffer.subarray(headerEnd + 4 + length);
      try {
        onMessage(JSON.parse(body) as Message);
      } catch {
        // A malformed message is skipped; the next one may be fine.
      }
    }
  });
}

export function writer(output: Writable): (m: Message) => void {
  return (m) => {
    const body = JSON.stringify(m);
    output.write(`Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`);
  };
}
