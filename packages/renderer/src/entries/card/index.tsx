import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/index.css';
import { AppProviders } from '@/components/layout/AppProviders';
import { CardFeature } from '@/features/card';
import { initSentry } from '@/lib/sentry';
import { applyLightTheme } from '@/styles/design-tokens';

initSentry();
logger.info('Document started', { entry: 'card' });

applyLightTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProviders>
      <CardFeature />
    </AppProviders>
  </StrictMode>,
);
