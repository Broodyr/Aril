/**
 * Fork: what the approval popups show. Each provider has a plain module that
 * turns the final transaction or message into a description; the popup shows
 * that and signs the same object.
 */
export interface DetailRow {
  label: string;
  value: string;
  /** smaller text under the value */
  note?: string;
  /** an address, hash or raw data */
  isCode?: boolean;
}

export interface Notice {
  level: 'info' | 'warning' | 'danger';
  text: string;
}
