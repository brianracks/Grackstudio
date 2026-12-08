export const HISTORY_LIMIT = 100;

export interface HistoryStacks<T> {
  past: T[];
  future: T[];
}

export function pushPast<T>(history: HistoryStacks<T>, before: T): HistoryStacks<T> {
  const past = [...history.past, before];
  if (past.length > HISTORY_LIMIT) past.splice(0, past.length - HISTORY_LIMIT);
  return { past, future: [] };
}

export function undoStep<T>(
  history: HistoryStacks<T>,
  current: T,
): { history: HistoryStacks<T>; current: T } | null {
  if (history.past.length === 0) return null;
  const previous = history.past[history.past.length - 1];
  return {
    current: previous,
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, current],
    },
  };
}

export function redoStep<T>(
  history: HistoryStacks<T>,
  current: T,
): { history: HistoryStacks<T>; current: T } | null {
  if (history.future.length === 0) return null;
  const next = history.future[history.future.length - 1];
  return {
    current: next,
    history: {
      past: [...history.past, current],
      future: history.future.slice(0, -1),
    },
  };
}
