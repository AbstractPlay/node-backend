import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

const { send } = vi.hoisted(() => ({
  send: vi.fn().mockResolvedValue({}),
}));

vi.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: vi.fn(() => ({ send })),
  PutMetricDataCommand: vi.fn((input: unknown) => input),
}));

import { logSubmitMoveTiming, publishSubmitMoveMetrics } from '../../lib/games/submitMoveMetrics.js';

describe('submitMoveMetrics', () => {
  const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

  beforeEach(() => {
    send.mockClear();
    logSpy.mockClear();
    process.env.ABSTRACT_PLAY_TABLE = 'abstractplay-prod';
  });

  afterEach(() => {
    delete process.env.ABSTRACT_PLAY_TABLE;
  });

  it('logs submitMoveTiming JSON', () => {
    logSubmitMoveTiming({ processingMs: 42 });
    expect(logSpy).toHaveBeenCalledOnce();
    const line = JSON.parse(String(logSpy.mock.calls[0]![0]));
    expect(line.submitMoveTiming).toEqual({ processingMs: 42 });
  });

  it('publishes processingMs with stage and ended dimensions', async () => {
    await publishSubmitMoveMetrics({ processingMs: 120, gameEnded: true });
    expect(send).toHaveBeenCalledOnce();
    const cmd = send.mock.calls[0]![0] as {
      Namespace: string;
      MetricData: { MetricName: string; Dimensions: { Name: string; Value: string }[] }[];
    };
    expect(cmd.Namespace).toBe('AbstractPlay/Correspondence');
    expect(cmd.MetricData[0]!.MetricName).toBe('SubmitMoveProcessingMs');
    expect(cmd.MetricData[0]!.Dimensions).toEqual([
      { Name: 'stage', Value: 'prod' },
      { Name: 'ended', Value: 'yes' },
    ]);
  });

  it('skips publish when processingMs is undefined', async () => {
    await publishSubmitMoveMetrics({});
    expect(send).not.toHaveBeenCalled();
  });
});