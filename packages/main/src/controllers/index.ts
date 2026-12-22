import { registerBackupControllers } from './backup.controller';
import { registerCardControllers } from './card.controller';
import { registerConfigControllers } from './config.controller';
import { registerDiagnosticsControllers } from './diagnostics.controller';
import { registerHistoryControllers } from './history.controller';
import { registerLocalModelControllers } from './local-model.controller';
import { registerPageTranslationHistoryControllers } from './page-translation-history.controller';
import { registerPersonasControllers } from './personas.controller';
import { registerShellControllers } from './shell.controller';
import { registerSystemControllers } from './system.controller';
import { registerTermControllers } from './term.controller';
import { registerTranslationControllers } from './translation.controller';
import { registerUpdaterControllers } from './updater.controller';
import { registerVocabularyControllers } from './vocabulary.controller';
import { registerWindowControllers } from './window.controller';

/**
 * 显式挂载注册所有 IPC Controllers
 * 对齐 specs-electron-fullstack / main/controller-patterns.md 规范
 */
export function registerAllControllers(): void {
  registerSystemControllers();
  registerConfigControllers();
  registerPersonasControllers();
  registerBackupControllers();
  registerDiagnosticsControllers();
  registerShellControllers();
  registerUpdaterControllers();
  registerWindowControllers();
  registerTranslationControllers();
  registerCardControllers();
  registerVocabularyControllers();
  registerHistoryControllers();
  registerPageTranslationHistoryControllers();
  registerTermControllers();
  registerLocalModelControllers();
}
