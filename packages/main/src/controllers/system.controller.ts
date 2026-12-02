import { performance } from 'node:perf_hooks';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { autoLaunchService } from '../services/auto-launch.service';
import { systemService } from '../services/system.service';
import { eventLoopMonitor } from '../telemetry/event-loop-monitor';
import { handleTraced } from '../telemetry/ipc-tracer';

export function registerSystemControllers(): void {
  handleTraced(IPC_CHANNELS.SYSTEM_PING, () => {
    const start = performance.now();
    const eventLoopLagMs = eventLoopMonitor.getLagAndReset();
    const data = systemService.getPing();
    const mainDurationMs = Math.round((performance.now() - start) * 100) / 100;
    return { ...data, mainDurationMs, eventLoopLagMs };
  });

  handleTraced(IPC_CHANNELS.SYSTEM_GET_INFO, () => systemService.getSystemInfo());

  handleTraced(IPC_CHANNELS.SYSTEM_GET_AUTO_LAUNCH_STATUS, () =>
    autoLaunchService.getAutoLaunchStatus(),
  );
}
