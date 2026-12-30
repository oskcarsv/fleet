/** The part of noVNC that Fleet uses. The package has no types of its own. */
declare module "@novnc/novnc" {
  export default class RFB extends EventTarget {
    constructor(target: HTMLElement, url: string);
    scaleViewport: boolean;
    viewOnly: boolean;
    focusOnClick: boolean;
    /** Private to noVNC: number of the sign-in method in use, -1 before one is chosen. */
    readonly _rfbAuthScheme: number;
    focus(options?: FocusOptions): void;
    sendCredentials(credentials: Record<string, string>): void;
    sendKey(keysym: number, code?: string, down?: boolean): void;
    disconnect(): void;
  }
}
