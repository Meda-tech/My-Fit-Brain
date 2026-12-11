'use client';

import { createContext } from 'react';

/** How the side panel inside a PanelHost closes: by changing only the address, with no trip to the server. */
export const PanelCloseContext = createContext<(() => void) | null>(null);
