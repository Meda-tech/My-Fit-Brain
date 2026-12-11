'use client';

import { createContext } from 'react';

/** How the side panel inside a PanelHost closes: by changing only the address, with no trip to the server. */
export const PanelCloseContext = createContext<(() => void) | null>(null);

/**
 * The slide of the side panel inside a PanelHost. One open shows two panels one after the other (the placeholder,
 * then the loaded content): the host keeps the time, so the second carries on where the first is instead of sliding
 * in again. Both are called from effects and event handlers only.
 */
export interface PanelSlide {
  /** Milliseconds since the panel of this open began to slide in (0 for the first panel: it starts the slide). */
  elapsed: () => number;
  /** Tells the host the panel has begun to slide out. */
  leave: () => void;
  /** True once the panel of this open has begun to slide out. */
  leaving: () => boolean;
}

export const PanelSlideContext = createContext<PanelSlide | null>(null);
