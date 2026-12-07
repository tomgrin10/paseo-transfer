import { ScrollView } from "@getpaseo/plugin/client/ui";
import { createElement, Fragment, type ComponentType } from "react";
import { View } from "react-native";

import {
  HOST_POPOVER_CONTENT,
  hostPopoversAreRawCanvas,
  popoverCanvas,
  type PopoverCanvasProps,
} from "./popover-canvas/index";

/**
 * How the header popup sits on this Paseo. 0.20 stopped padding and scrolling popover bodies
 * (getpaseo/paseo#12088); older Paseo still pads them 12px and scrolls them.
 */
export interface PopupCanvas {
  /** The phone sheet's canvas: pads and scrolls on 0.20+, a pass-through before. */
  Canvas: ComponentType<PopoverCanvasProps>;
  /**
   * The desktop popup's own padding: the old host's 12px on 0.20+, none before. It scrolls its
   * body and pins its actions itself, sized to the host's 440px box, so it takes no second scroller.
   */
  inset: number;
}

export function popupCanvas(client: unknown): PopupCanvas {
  const raw = hostPopoversAreRawCanvas(client);
  return {
    Canvas: popoverCanvas({ createElement, Fragment, View, ScrollView }, raw),
    inset: raw ? HOST_POPOVER_CONTENT.padding : 0,
  };
}
