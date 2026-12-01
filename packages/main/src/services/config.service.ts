import type { AppConfig, UpdateConfigInput } from '@app/shared/schemas/config';
import { getCaptureSupervisorModule } from '../modules/capture-supervisor.module';
import { getAppConfigStore } from '../modules/config.module';
import { getLogManager } from '../modules/log.module';
import { applyNativeThemeSource } from '../modules/native-theme.module';
import { getTrayManager } from '../modules/tray.module';
import { autoLaunchService } from './auto-launch.service';

export class ConfigService {
  private readonly logger = getLogManager().scoped(this);

  getConfig(): AppConfig {
    return getAppConfigStore().getAll();
  }

  updateConfig(input: UpdateConfigInput): AppConfig {
    if (input.autoLaunch !== undefined) {
      // 开机自启变更优先同步底层操作系统；失败直接阻断落盘并由 Controller 向上抛出
      autoLaunchService.setAutoLaunch(input.autoLaunch);
    }
    const updated = getAppConfigStore().set(input);
    if (input.theme !== undefined) {
      // 主题偏好变更即时同步系统级主题（nativeTheme），无需重启即原生 UI 生效
      applyNativeThemeSource(input.theme);
    }
    if (input.language !== undefined) {
      // 语言偏好变更即时同步托盘菜单文案
      getTrayManager().updateLanguage(input.language);
    }
    this.pushDotAppearance(updated);
    this.logger.info('App config updated:', input);
    return updated;
  }

  resetConfig(): AppConfig {
    // 恢复默认配置时联动清除底层操作系统自启项；
    // 与 updateConfig 不同，重置的目标是「尽力回到可用状态」，
    // 系统调用失败只降级告警，不能中断后续的配置/主题/托盘恢复
    try {
      autoLaunchService.setAutoLaunch(false);
    } catch (err) {
      this.logger.warn('Failed to clear OS login item during reset; continuing:', err);
    }
    const reset = getAppConfigStore().reset();
    // 恢复到默认主题偏好，同样需要同步 themeSource 与系统托盘语言
    applyNativeThemeSource(reset.theme);
    getTrayManager().updateLanguage(reset.language);
    this.pushDotAppearance(reset);
    this.logger.info('App config reset to defaults');
    return reset;
  }

  /**
   * 圆点外观（显示 Logo / 反色）变更即时推送到原生圆点，下一拍出现即生效，无需重启。
   * 取词子进程尚未就绪时静默忽略，待其握手完成后由 capture-supervisor 从配置读取并补推。
   */
  private pushDotAppearance(config: AppConfig): void {
    try {
      getCaptureSupervisorModule().setDotAppearance(config.dotShowLogo, config.dotInverted);
    } catch {
      // 取词服务尚未初始化时忽略
    }
  }
}

export const configService = new ConfigService();
