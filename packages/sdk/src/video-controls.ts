import type { VideoCaptions } from './video-captions.js';

/** What the controls use of a `<video>`, besides what the player does. */
export interface ControlledElement {
  volume: number;
  muted: boolean;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** What is used of the element that holds the `<video>` and its controls: what fills the screen. */
export interface VideoFrame {
  readonly ownerDocument: {
    readonly fullscreenEnabled: boolean;
    exitFullscreen(): Promise<void>;
    addEventListener(type: 'pointerdown', listener: (event: { composedPath(): readonly unknown[] }) => void): void;
    removeEventListener(type: 'pointerdown', listener: (event: { composedPath(): readonly unknown[] }) => void): void;
  };
  requestFullscreen(): Promise<void>;
  /** The page or the shadow tree it is in: only that one knows which of its elements fills the screen. */
  getRootNode(): unknown;
  addEventListener(type: 'fullscreenchange', listener: () => void): void;
  removeEventListener(type: 'fullscreenchange', listener: () => void): void;
}

/** The menu of the gear: the list of what there is to choose, or one of them. */
export type VideoMenu = 'MAIN' | 'QUALITY' | 'SUBTITLES' | 'AUDIO' | 'SPEED';
/** Where a key was pressed: on the picture, on the line of the time, or on another of the controls, which has keys of its own. */
export type VideoKeyPlace = 'PICTURE' | 'TIME' | 'OTHER';

export const VIDEO_SPEEDS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** What the controls ask of the player they are of. */
export interface ControlledPlayer {
  readonly paused: boolean;
  readonly time: number;
  readonly captions: VideoCaptions;
  toggle(): void;
  seek(seconds: number): void;
}

const SEEN_MS = 3000;
const STEP_SECONDS = 5;
const STEP_VOLUME = 0.1;

/** Only an iPhone needs it: there a page fills the screen with a `<video>` and nothing else. */
interface NativeFullscreen {
  webkitEnterFullscreen?(): void;
}

/**
 * The controls of the video of an article (ADR-0179 §6), for whoever draws them instead of leaving them to the browser (`controls`): when they are seen, the menu of the gear, the whole screen, the
 * sound and the keys. They begin with `attach`, which also takes the subtitles from the browser: it would draw them under the controls, so they are drawn with `captions.lines`.
 */
export class VideoControls {
  menu: VideoMenu | undefined;
  /** From 0 to 1. */
  volume = 1;
  muted = false;

  private readonly player: ControlledPlayer;
  private readonly changed: () => void;
  private frame: VideoFrame | undefined;
  private element: (ControlledElement & NativeFullscreen) | undefined;
  /** Somebody used them a moment ago. */
  private awake: ReturnType<typeof setTimeout> | undefined;
  /** The keyboard is in them: what has the focus is never hidden. */
  private held = false;
  /** What was last used over it: `mouse`, `touch` or `pen`. */
  private pointer = 'mouse';

  /** Everything changed its place: they are seen where they are now. */
  private readonly filled = (): void => {
    this.wake();
    this.changed();
  };
  /** A press anywhere else in the page closes the menu. */
  private readonly pressedElsewhere = (event: { composedPath(): readonly unknown[] }): void => {
    if (this.menu !== undefined && !event.composedPath().includes(this.frame)) this.close();
  };
  private readonly listeners: Readonly<Record<string, () => void>> = {
    volumechange: () => {
      if (this.element === undefined || (this.element.volume === this.volume && this.element.muted === this.muted)) return;
      [this.volume, this.muted] = [this.element.volume, this.element.muted];
      this.changed();
    },
    // The player of the browser takes the whole screen, or a window of its own, and draws the subtitles there.
    webkitbeginfullscreen: () => this.player.captions.draw('BROWSER'),
    webkitendfullscreen: () => this.player.captions.draw('PAGE'),
    enterpictureinpicture: () => this.player.captions.draw('BROWSER'),
    leavepictureinpicture: () => this.player.captions.draw('PAGE'),
  };

  constructor(player: ControlledPlayer, changed: () => void) {
    this.player = player;
    this.changed = changed;
  }

  /** What holds the `<video>` and these controls, or that there is none any more. The same one again changes nothing. */
  readonly attach = (frame: VideoFrame | undefined): void => {
    if (frame === this.frame) return;
    this.frame?.removeEventListener('fullscreenchange', this.filled);
    this.frame?.ownerDocument.removeEventListener('pointerdown', this.pressedElsewhere);
    this.frame = frame;
    this.player.captions.draw(frame === undefined ? 'BROWSER' : 'PAGE');
    if (frame === undefined) return this.sleep();
    frame.addEventListener('fullscreenchange', this.filled);
    frame.ownerDocument.addEventListener('pointerdown', this.pressedElsewhere);
    this.wake();
  };

  /** Whether they are used: the browser draws its own otherwise. */
  get used(): boolean {
    return this.frame !== undefined;
  }

  get shown(): boolean {
    return this.player.paused || this.menu !== undefined || this.held || this.awake !== undefined;
  }

  get full(): boolean {
    return this.frame !== undefined && (this.frame.getRootNode() as { readonly fullscreenElement?: unknown }).fullscreenElement === this.frame;
  }

  /** Whether there is a way to fill the screen here: a page inside another needs its permission. */
  get canFill(): boolean {
    return this.frame !== undefined && (this.fills || this.element?.webkitEnterFullscreen !== undefined);
  }

  toggleFull(): void {
    if (!this.canFill || this.frame === undefined) return;
    if (this.full) this.frame.ownerDocument.exitFullscreen().catch(() => undefined);
    else if (this.fills) this.frame.requestFullscreen().catch(() => undefined);
    else this.element?.webkitEnterFullscreen?.();
  }

  /** Raising it turns the sound on, and lowering it to nothing turns it off. */
  setVolume(volume: number): void {
    this.sound(Math.round(Math.min(1, Math.max(0, volume)) * 100) / 100, volume <= 0);
  }

  toggleMuted(): void {
    this.sound(this.muted && this.volume === 0 ? 0.5 : this.volume, !this.muted);
  }

  open(menu: VideoMenu): void {
    this.menu = menu;
    this.changed();
  }

  close(): void {
    if (this.menu === undefined) return;
    this.menu = undefined;
    this.wake();
    this.changed();
  }

  /** Something moved over it, or was put on it. A finger does it whenever it presses: what it wants is told by `pressed`. */
  moved(pointer: string): void {
    this.pointer = pointer;
    if (pointer !== 'touch') this.wake();
  }

  left(pointer: string): void {
    if (pointer === 'touch') return;
    const shown = this.shown;
    this.sleep();
    if (shown !== this.shown) this.changed();
  }

  /** The picture was pressed, with what was last over it: with a finger, only to see the controls or to hide them. */
  pressed(): void {
    if (this.menu !== undefined) return this.close();
    if (this.pointer !== 'touch') {
      this.wake();
      return this.player.toggle();
    }
    if (this.awake === undefined) return this.wake();
    this.sleep();
    this.changed();
  }

  /** Whether the keyboard has its focus in one of them. */
  hold(held: boolean): void {
    if (held === this.held) return;
    this.held = held;
    this.wake();
    this.changed();
  }

  /** Whether the key did something: then it does nothing else in the page. */
  key(key: string, place: VideoKeyPlace): boolean {
    this.wake();
    const action = this.actionOf(key.length === 1 ? key.toLowerCase() : key, place);
    action?.();
    return action !== undefined;
  }

  /** They are used now: they stay a moment longer. */
  wake(): void {
    if (this.frame === undefined) return;
    const shown = this.shown;
    clearTimeout(this.awake);
    this.awake = setTimeout(() => {
      this.awake = undefined;
      if (!this.shown) this.changed();
    }, SEEN_MS);
    if (!shown) this.changed();
  }

  /** The `<video>` that plays now, or none: the player says it. It is as loud as the one before. */
  follow(element: ControlledElement | undefined): void {
    for (const [type, listener] of Object.entries(this.listeners)) this.element?.removeEventListener(type, listener);
    this.element = element;
    if (element === undefined) {
      this.menu = undefined;
      this.held = false;
      return this.sleep();
    }
    [element.volume, element.muted] = [this.volume, this.muted];
    for (const [type, listener] of Object.entries(this.listeners)) element.addEventListener(type, listener);
    this.wake();
  }

  private get fills(): boolean {
    return this.frame?.ownerDocument.fullscreenEnabled === true;
  }

  private sound(volume: number, muted: boolean): void {
    [this.volume, this.muted] = [volume, muted];
    if (this.element !== undefined) [this.element.volume, this.element.muted] = [volume, muted];
    this.wake();
    this.changed();
  }

  private actionOf(key: string, place: VideoKeyPlace): (() => void) | undefined {
    const { player } = this;
    const [forward, back] = [() => player.seek(player.time + STEP_SECONDS), () => player.seek(player.time - STEP_SECONDS)];
    if (key === 'Escape') return this.menu === undefined ? undefined : () => this.close();
    if (key === 'k' || (key === ' ' && place === 'PICTURE')) return () => player.toggle();
    if (key === 'm') return () => this.toggleMuted();
    if (key === 'c' && player.captions.languages.length > 0) return () => player.captions.toggle();
    if (key === 'f' && this.canFill) return () => this.toggleFull();
    if (place === 'OTHER') return undefined;
    if (key === 'ArrowRight' || (key === 'ArrowUp' && place === 'TIME')) return forward;
    if (key === 'ArrowLeft' || (key === 'ArrowDown' && place === 'TIME')) return back;
    if (key === 'ArrowUp') return () => this.setVolume(this.volume + STEP_VOLUME);
    if (key === 'ArrowDown') return () => this.setVolume(this.volume - STEP_VOLUME);
    return undefined;
  }

  private sleep(): void {
    clearTimeout(this.awake);
    this.awake = undefined;
  }
}
