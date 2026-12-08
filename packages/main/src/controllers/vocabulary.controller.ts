import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  deleteWordInputSchema,
  getByWordSchema,
  listWordsInputSchema,
  saveWordInputSchema,
  undoDeleteInputSchema,
  updateWordTagsInputSchema,
} from '@app/shared/schemas/vocabulary';
import { vocabularyService } from '../services/vocabulary.service';
import { handleTraced } from '../telemetry/ipc-tracer';

export function registerVocabularyControllers(): void {
  handleTraced(IPC_CHANNELS.VOCABULARY_SAVE, { schema: saveWordInputSchema }, (data) =>
    vocabularyService.saveWord(data),
  );

  handleTraced(IPC_CHANNELS.VOCABULARY_LIST, { schema: listWordsInputSchema.default({}) }, (data) =>
    vocabularyService.listWords(data),
  );

  handleTraced(IPC_CHANNELS.VOCABULARY_GET_BY_WORD, { schema: getByWordSchema }, (data) =>
    vocabularyService.getByWord(data.word),
  );

  handleTraced(IPC_CHANNELS.VOCABULARY_COUNT, () => vocabularyService.getCount());

  handleTraced(IPC_CHANNELS.VOCABULARY_DELETE, { schema: deleteWordInputSchema }, (data) =>
    vocabularyService.deleteWord(data.id),
  );

  handleTraced(IPC_CHANNELS.VOCABULARY_UNDO_DELETE, { schema: undoDeleteInputSchema }, (data) =>
    vocabularyService.undoDelete(data.batchId),
  );

  handleTraced(IPC_CHANNELS.VOCABULARY_CLEAR, () => vocabularyService.clearAll());

  handleTraced(IPC_CHANNELS.VOCABULARY_EXPORT_CSV, () => vocabularyService.exportCsv());

  handleTraced(IPC_CHANNELS.VOCABULARY_UPDATE_TAGS, { schema: updateWordTagsInputSchema }, (data) =>
    vocabularyService.updateTags(data.id, data.tags),
  );
}
