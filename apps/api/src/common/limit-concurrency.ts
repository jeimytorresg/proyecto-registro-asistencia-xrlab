export type LimitedRunner = <T>(task: () => Promise<T>) => Promise<T>;

export function limitConcurrency(max: number): LimitedRunner {
  const waiting: (() => void)[] = [];
  let active = 0;

  async function takeTurn(): Promise<void> {
    if (active < max) {
      active += 1;
      return;
    }

    await new Promise<void>((resolve) => waiting.push(resolve));
  }

  function giveTurn(): void {
    const next = waiting.shift();

    if (next) {
      next();
      return;
    }

    active -= 1;
  }

  return async (task) => {
    await takeTurn();

    try {
      return await task();
    } finally {
      giveTurn();
    }
  };
}
