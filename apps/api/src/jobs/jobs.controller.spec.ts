import type { DailyJobService } from './daily-job.service';
import { JobsAdminController, JobsController } from './jobs.controller';

describe('JobsController', () => {
  const dailyJob = {
    run: jest.fn().mockResolvedValue({
      jobRunId: 'run-1',
      status: 'SUCCEEDED',
      summary: {},
    }),
    lastRuns: jest.fn().mockResolvedValue([]),
  };

  it('el cron corre el job marcado como CRON', async () => {
    await new JobsController(dailyJob as unknown as DailyJobService).runDaily();

    expect(dailyJob.run).toHaveBeenCalledWith('CRON');
  });

  it('el admin lo corre a mano y ve las últimas corridas', async () => {
    const controller = new JobsAdminController(dailyJob as unknown as DailyJobService);

    await controller.runDaily();
    await controller.lastRuns();

    expect(dailyJob.run).toHaveBeenLastCalledWith('ADMIN');
    expect(dailyJob.lastRuns).toHaveBeenCalled();
  });
});
