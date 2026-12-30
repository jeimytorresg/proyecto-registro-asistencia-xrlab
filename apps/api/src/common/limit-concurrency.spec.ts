import { limitConcurrency } from './limit-concurrency';

describe('limitConcurrency', () => {
  it('nunca pasa del máximo y atiende en orden de llegada', async () => {
    const run = limitConcurrency(2);
    const order: number[] = [];
    let active = 0;
    let peak = 0;

    await Promise.all(
      [1, 2, 3, 4, 5, 6].map((id) =>
        run(async () => {
          active += 1;
          peak = Math.max(peak, active);
          order.push(id);
          await new Promise((resolve) => setTimeout(resolve, 5));
          active -= 1;
        }),
      ),
    );

    expect(peak).toBe(2);
    expect(order).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('una tarea que falla libera su lugar', async () => {
    const run = limitConcurrency(1);

    await expect(run(() => Promise.reject(new Error('falló')))).rejects.toThrow('falló');
    await expect(run(() => Promise.resolve('sigue'))).resolves.toBe('sigue');
  });
});
