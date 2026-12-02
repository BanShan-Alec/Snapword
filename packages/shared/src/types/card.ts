import type { SelectionPayload } from '../schemas/capture';

export interface CardActionPayload {
  action: 'translate' | 'notice' | 'auto_pin';
  text?: string;
  context?: string;
  mode?: 'word' | 'sentence';
  notice?: string;
  selection?: SelectionPayload;
}
