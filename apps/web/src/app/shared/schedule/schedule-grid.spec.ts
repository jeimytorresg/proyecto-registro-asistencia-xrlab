import { blocksToCells, cellKey, cellsToBlocks, paintCells } from './schedule-grid';

const block = (dayOfWeek: number, startTime: string, endTime: string) => ({ dayOfWeek, startTime, endTime });

describe('schedule-grid', () => {
  it('une las horas seguidas en un bloque por día', () => {
    const cells = new Set([cellKey(1, 9), cellKey(1, 10), cellKey(1, 11), cellKey(1, 14), cellKey(3, 19)]);

    expect(cellsToBlocks(cells)).toEqual([
      block(1, '09:00', '12:00'),
      block(1, '14:00', '15:00'),
      block(3, '19:00', '20:00'),
    ]);
  });

  it('convierte bloques en horas y de vuelta', () => {
    const blocks = [block(2, '10:00', '13:00'), block(5, '09:00', '10:00')];

    expect(cellsToBlocks(blocksToCells(blocks))).toEqual([block(2, '10:00', '13:00'), block(5, '09:00', '10:00')]);
  });

  it('solo cuenta las horas completas dentro de 09:00 a 20:00', () => {
    // 08:00–13:00 cubre completas 09..12; 19:30–21:00 no cubre completa ninguna hora.
    const cells = blocksToCells([block(1, '08:00', '13:00'), block(2, '19:30', '21:00')]);

    expect(cellsToBlocks(cells)).toEqual([block(1, '09:00', '13:00')]);
  });

  it('da un rótulo en la primera hora de cada bloque y un índice por bloque', () => {
    const painted = paintCells(new Set([cellKey(1, 9), cellKey(1, 10), cellKey(1, 13)]));

    expect(painted.get(cellKey(1, 9))).toEqual({ block: 0, first: true, label: '9–11' });
    expect(painted.get(cellKey(1, 10))).toEqual({ block: 0, first: false, label: '9–11' });
    expect(painted.get(cellKey(1, 13))).toEqual({ block: 1, first: true, label: '13–14' });
  });

  it('sin horas no hay bloques', () => {
    expect(cellsToBlocks(new Set())).toEqual([]);
  });
});
