// A phone the persona holds: a simulator or emulator running a native app.
// Seen through the accessibility tree and a screenshot, acted on by touch; nothing reaches into the app.
import type { Box } from '@dxts/perceive/perceive/extract.ts';

// In points from the screen's top left (iOS points, Android dp).
export interface NativeNode {
  role: NativeRole;
  label: string;
  id?: string;                     // XCUITest identifier, Android resource id
  value?: string;
  placeholder?: string;
  frame: Box;
  enabled: boolean;
  selected?: boolean;
  focused?: boolean;
  children: NativeNode[];
}

export type NativeRole = 'button' | 'link' | 'text' | 'textbox' | 'searchbox' | 'switch' | 'checkbox' | 'slider' | 'image'
  | 'tab' | 'cell' | 'navbar' | 'tabbar' | 'toolbar' | 'keyboard' | 'key' | 'alert' | 'list' | 'scroll' | 'other';

export interface NativeSnapshot {
  root: NativeNode;
  screenshot: string;              // PNG, at the device's pixels
  screen: { width: number; height: number; scale: number };   // points, and pixels per point
}

export interface Device {
  readonly platform: 'ios' | 'android';
  readonly app: string;            // bundle id or package
  /** A multiple of the default. */
  textSize(scale: number): Promise<void>;
  launch(): Promise<void>;
  snapshot(): Promise<NativeSnapshot>;
  tap(x: number, y: number): Promise<void>;
  type(text: string): Promise<void>;
  swipe(x: number, y: number, dx: number, dy: number): Promise<void>;
  /** Android's back gesture; on iOS, the swipe in from the left edge. */
  back(): Promise<void>;
  close(): Promise<void>;
}

// "ios-app://dev.homunculus.pilot", "android-app://com.example.app": a goal's start names the app this way.
export function nativeTarget(startUrl: string): { platform: 'ios' | 'android'; app: string } | undefined {
  const m = startUrl.match(/^(ios|android)-app:\/\/([^/?#]+)/);
  return m ? { platform: m[1] as 'ios' | 'android', app: m[2]! } : undefined;
}

export function flatten(n: NativeNode, out: NativeNode[] = []): NativeNode[] {
  out.push(n);
  for (const c of n.children) flatten(c, out);
  return out;
}
