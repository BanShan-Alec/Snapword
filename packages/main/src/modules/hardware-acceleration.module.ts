import type { AppModule } from '../runtime/app-module';
import type { ModuleContext } from '../runtime/module-context';

export class HardwareAccelerationModule implements AppModule {
  private readonly shouldBeDisabled: boolean;

  constructor({ enable }: { enable: boolean }) {
    this.shouldBeDisabled = !enable;
  }

  enable({ app }: ModuleContext): Promise<void> | void {
    if (this.shouldBeDisabled) {
      app.disableHardwareAcceleration();
    }
  }
}

export function hardwareAccelerationMode(
  ...args: ConstructorParameters<typeof HardwareAccelerationModule>
) {
  return new HardwareAccelerationModule(...args);
}
