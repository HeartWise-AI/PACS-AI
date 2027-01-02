/** A WebSocket whose server is the test. */
export class FakeWebSocket {
  static all: FakeWebSocket[] = [];
  /** The most sockets that were open at once. */
  static most = 0;
  static get last(): FakeWebSocket {
    return FakeWebSocket.all[FakeWebSocket.all.length - 1];
  }
  /** Sockets the page has not closed. */
  static get open(): FakeWebSocket[] {
    return FakeWebSocket.all.filter(socket => !socket.closed);
  }

  sent: any[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(public url: string) {
    FakeWebSocket.all.push(this);
    FakeWebSocket.most = Math.max(FakeWebSocket.most, FakeWebSocket.open.length);
  }
  send(frame: string) {
    this.sent.push(JSON.parse(frame));
  }
  close() {
    this.closed = true;
  }

  accept() {
    this.onopen?.();
  }
  event(event: object) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
  drop(code: number) {
    this.closed = true;
    this.onclose?.({ code });
  }
}

export function installFakeWebSocket() {
  const real = window.WebSocket;
  beforeEach(() => {
    FakeWebSocket.all = [];
    FakeWebSocket.most = 0;
    (window as any).WebSocket = FakeWebSocket;
  });
  afterEach(() => {
    window.WebSocket = real;
  });
}
