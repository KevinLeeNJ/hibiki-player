import { app } from 'electron';
import { join } from 'node:path';

import { LocalStore } from './local-store';

import { getBackend } from '/@/main/features/core/backend';

// Resolve lazily: development redirects userData after this module is imported.
export const localStore = new LocalStore(getBackend, () =>
    join(app.getPath('userData'), 'local-store.sqlite3'),
);
