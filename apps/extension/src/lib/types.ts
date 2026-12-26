export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A selected region or an attached file. */
export interface Picture {
  id: string;
  name: string;
  dataUrl: string;
}

/** One chat on the page. */
export interface Chat {
  id: string;
  /** The last selected region. The card opens next to it. */
  region: Area;
  /** Images that go with the next question. */
  images: Picture[];
  notice: string;
  /** Grows with each use, so the largest number is the chat used last. */
  used: number;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  text: string;
  images?: Picture[];
  /** The page that the user attached. */
  link?: string;
  /** Who answers. */
  name?: string;
  live?: boolean;
  error?: string;
}
