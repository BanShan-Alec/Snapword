import { closeDatabase, initDatabase } from '../db/client';
import type { AppModule } from '../runtime/app-module';
import type { ModuleContext } from '../runtime/module-context';
import { configService } from '../services/config.service';
import { dictService } from '../services/dict.service';
import { personasService } from '../services/personas.service';
import { translationCacheService } from '../services/translation-cache.service';
import { getLogManager } from './log.module';

export class DatabaseModule implements AppModule {
  private readonly logger = getLogManager().scoped('DatabaseModule');

  enable({ app: electronApp }: ModuleContext): void {
    try {
      this.logger.info('Initializing SQLite database with Drizzle ORM');
      initDatabase();
      personasService.ensureInitialized();
      configService.syncFromDatabase();
      try {
        const cleanup = translationCacheService.cleanupOnStartup();
        if (cleanup.expired > 0 || cleanup.evicted > 0) {
          this.logger.info(
            `Translation cache startup cleanup: expired=${cleanup.expired}, evicted=${cleanup.evicted}`,
          );
        }
      } catch (cleanupErr) {
        this.logger.warn('Translation cache startup cleanup failed:', cleanupErr);
      }
      this.logger.info('Database initialized, personas seeded, and settings synced successfully');
    } catch (err) {
      this.logger.error('Failed to initialize database:', err);
    }

    electronApp.on('will-quit', () => {
      try {
        closeDatabase();
      } catch (err) {
        this.logger.warn('Error closing database on will-quit:', err);
      }
      try {
        dictService.close();
      } catch (err) {
        this.logger.warn('Error closing dictionary database on will-quit:', err);
      }
    });
  }
}

let dbModuleInstance: DatabaseModule | null = null;

export function createDatabaseModule(): DatabaseModule {
  if (!dbModuleInstance) {
    dbModuleInstance = new DatabaseModule();
  }
  return dbModuleInstance;
}
