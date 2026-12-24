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
