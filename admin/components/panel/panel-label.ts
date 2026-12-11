// The name a side panel shows at its top while its content loads: the row that was clicked already knows it.
// Browser only (set in a click handler, read by PanelHost).
let pending: { id: string; label: string } | null = null;

export function rememberPanelLabel(id: string, label: string | undefined): void {
  pending = label ? { id, label } : null;
}

export function panelLabel(id: string): string | null {
  return pending?.id === id ? pending.label : null;
}
