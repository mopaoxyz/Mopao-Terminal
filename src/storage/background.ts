let keepAlive: ((task: Promise<unknown>) => void) | undefined;
export function setBackgroundHandler(handler: (task: Promise<unknown>) => void) { keepAlive = handler; }
export function background(task: Promise<unknown>) {
  const handled = task.catch(() => undefined);
  keepAlive?.(handled);
}
