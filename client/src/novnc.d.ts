declare module "@novnc/novnc" {
  export default class RFB extends EventTarget {
    constructor(target: HTMLElement, url: string);
    scaleViewport: boolean;
    viewOnly: boolean;
    focusOnClick: boolean;
    sendCredentials(credentials: Record<string, string>): void;
    sendKey(keysym: number, code?: string, down?: boolean): void;
    disconnect(): void;
  }
}
