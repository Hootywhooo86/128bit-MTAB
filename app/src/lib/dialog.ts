/**
 * Pop-up questions in the app's own pixel style. A drop-in for React Native's Alert (which
 * shows Android's plain grey box, and nothing at all on Windows); drawn by DialogHost.
 */
export type DialogButton = { text: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => unknown };
export type Dialog = { title: string; message?: string; buttons: DialogButton[] };

let queue: Dialog[] = [];
const listeners = new Set<() => void>();
const set = (next: Dialog[]) => {
  queue = next;
  listeners.forEach((fn) => fn());
};

export const Alert = {
  alert(title: string, message?: string, buttons: DialogButton[] = [{ text: 'OK' }]) {
    set([...queue, { title, message, buttons }]);
  },
};

/** The question on screen now; the next one waits for its answer. */
export const currentDialog = () => queue[0];

export function onDialog(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Close the current question, then do what the button says. */
export function answerDialog(button?: DialogButton) {
  set(queue.slice(1));
  button?.onPress?.();
}
