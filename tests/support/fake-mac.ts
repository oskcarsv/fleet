import type { WebSocket } from "ws";

/** A pointer drawn by the Mac: every pixel solid, or none. */
export type Shape = "none" | "transparent" | "visible";

/** Just enough of macOS Screen Sharing to sign in with any password, draw a pointer and note the input. */
export class FakeMac {
  /** Keys as "+keysym" and "-keysym", in hexadecimal. */
  readonly keys: string[] = [];
  clicks = 0;
  /** Changes of the mouse buttons, as "mask@x,y". */
  readonly buttons: string[] = [];
  #mask = 0;
  /** How often someone signed in. */
  signIns = 0;
  /** Sign-in method to offer: 30 is Apple's, 2 a VNC password, 1 none. */
  method = 30;
  /** What follows a sign-in: nothing at all, or a refusal with this reason. */
  answer: "accept" | "silence" | { refuse: string } = "accept";
  /** Accepts connections, but says nothing. */
  stuck = false;
  #socket?: WebSocket;
  #data = Buffer.alloc(0);
  #waiting?: { size: number; resolve: (data: Buffer) => void };

  accept(socket: WebSocket): void {
    this.#socket = socket;
    this.#data = Buffer.alloc(0);
    this.#waiting = undefined;
    this.#mask = 0;
    socket.on("message", (data: Buffer) => {
      this.#data = Buffer.concat([this.#data, data]);
      this.#deliver();
    });
    if (!this.stuck) void this.#serve(socket);
  }

  #deliver(): void {
    const next = this.#waiting;
    if (!next || this.#data.length < next.size) return;
    this.#waiting = undefined;
    const data = this.#data.subarray(0, next.size);
    this.#data = this.#data.subarray(next.size);
    next.resolve(data);
  }

  #read(size: number): Promise<Buffer> {
    return new Promise((resolve) => {
      this.#waiting = { size, resolve };
      this.#deliver();
    });
  }

  async #serve(socket: WebSocket): Promise<void> {
    socket.send(Buffer.from("RFB 003.008\n"));
    await this.#read(12);
    socket.send(Buffer.from([1, this.method]));
    await this.#read(1);
    if (this.method === 30) await this.#signIn(socket);
    if (this.method === 2) {
      socket.send(Buffer.alloc(16, 5));
      await this.#read(16);
      this.signIns++;
    }
    if (this.answer === "silence") return;
    if (this.answer !== "accept") {
      const reason = Buffer.from(this.answer.refuse);
      socket.send(Buffer.concat([Buffer.from([0, 0, 0, 1, 0, 0, 0, reason.length]), reason]));
      return;
    }
    socket.send(Buffer.alloc(4));
    await this.#read(1);
    const init = Buffer.alloc(24);
    init.writeUInt16BE(1280, 0);
    init.writeUInt16BE(800, 2);
    init.set([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0], 4);
    socket.send(init);
    await this.#follow();
  }

  async #signIn(socket: WebSocket): Promise<void> {
    const keySize = 128;
    const prime = Buffer.alloc(keySize, 255);
    socket.send(Buffer.concat([Buffer.from([0, 2, 0, keySize]), prime, Buffer.alloc(keySize, 7)]));
    await this.#read(128 + keySize);
    this.signIns++;
  }

  async #follow(): Promise<void> {
    while (true) {
      const [type] = await this.#read(1);
      if (type === 0) await this.#read(19);
      else if (type === 2) await this.#read((await this.#read(3)).readUInt16BE(1) * 4);
      else if (type === 3) await this.#read(9);
      else if (type === 4) {
        const message = await this.#read(7);
        this.keys.push((message[0] ? "+" : "-") + message.readUInt32BE(3).toString(16));
      } else if (type === 5) {
        const pointer = await this.#read(5);
        const mask = pointer[0]!;
        if (mask & 1) this.clicks++;
        if (mask !== this.#mask)
          this.buttons.push(`${mask}@${pointer.readUInt16BE(1)},${pointer.readUInt16BE(3)}`);
        this.#mask = mask;
      } else if (type === 6) {
        await this.#read(Math.abs((await this.#read(7)).readInt32BE(3)));
      } else throw new Error(`Unexpected message ${type}`);
    }
  }

  /** Ends the connection from outside, as iOS does when another app opens. */
  drop(): void {
    this.#socket!.terminate();
  }

  /** Sends a pointer of 16 by 16 pixels, or an empty one. */
  drawPointer(shape: Shape): void {
    const size = shape === "none" ? 0 : 16;
    const header = Buffer.alloc(16);
    header.writeUInt16BE(1, 2);
    header.writeUInt16BE(size, 8);
    header.writeUInt16BE(size, 10);
    header.writeInt32BE(-239, 12);
    const mask = Buffer.alloc((size / 8) * size, shape === "visible" ? 255 : 0);
    this.#socket!.send(Buffer.concat([header, Buffer.alloc(size * size * 4, 90), mask]));
  }
}
